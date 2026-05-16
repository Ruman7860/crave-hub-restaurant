import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import {
  CartItemResponse,
  CartItemValidationStatus,
  CartPricing,
  CartResponse,
  CartValidationIssue,
} from './interfaces/cart-response.interface';

type DecimalLike = {
  toNumber?: () => number;
  toString: () => string;
};

type MenuItemRow = {
  id: string;
  restaurantId: string;
  name: string;
  image: string | null;
  price: DecimalLike | number | string;
  discountedPrice: DecimalLike | number | string | null;
  isVeg: boolean | null;
  isAvailable: boolean;
  restaurantName: string;
  restaurantOpen: boolean;
};

type CartRow = {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantImage: string | null;
  restaurantOpen: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type CartItemRow = {
  id: string;
  cartId: string;
  menuItemId: string;
  restaurantId: string | null;
  itemName: string;
  itemImage: string | null;
  price: DecimalLike | number | string;
  discountedPrice: DecimalLike | number | string | null;
  isVeg: boolean | null;
  quantity: number;
  liveExists: boolean;
  liveAvailable: boolean | null;
  livePrice: DecimalLike | number | string | null;
  liveDiscountedPrice: DecimalLike | number | string | null;
  createdAt: Date;
  updatedAt: Date;
};

type ActiveCartData = {
  cart: CartRow;
  items: CartItemRow[];
};

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  async findActive(user: AuthUser) {
    const cart = await this.getActiveCart(user.id);
    return cart ? this.toCartResponse(cart) : null;
  }

  async addItem(user: AuthUser, dto: AddCartItemDto) {
    const quantity = dto.quantity ?? 1;
    if (quantity < 1) {
      throw new BadRequestException('Quantity must be at least 1');
    }

    const menuItem = await this.getMenuItem(dto.menuItemId);

    if (!menuItem) {
      throw new NotFoundException('Menu item not found');
    }

    if (!menuItem.isAvailable) {
      throw new BadRequestException('Menu item is currently unavailable');
    }

    if (!menuItem.restaurantOpen) {
      throw new BadRequestException('Restaurant is currently closed');
    }

    const activeCart = await this.getActiveCart(user.id);
    const isRestaurantSwitch =
      activeCart && activeCart.cart.restaurantId !== menuItem.restaurantId;

    if (isRestaurantSwitch && !dto.forceReplace) {
      throw new ConflictException({
        code: 'RESTAURANT_SWITCH_REQUIRED',
        message: 'Cart contains items from another restaurant',
        currentRestaurant: {
          id: activeCart.cart.restaurantId,
          name: activeCart.cart.restaurantName,
        },
        nextRestaurant: {
          id: menuItem.restaurantId,
          name: menuItem.restaurantName,
        },
      });
    }

    if (isRestaurantSwitch) {
      await this.prisma.$executeRaw`
        DELETE FROM "Cart"
        WHERE "userId" = ${user.id};
      `;
    }

    const cartId = await this.upsertCart(user.id, menuItem.restaurantId);
    await this.upsertCartItem(cartId, menuItem, quantity);
    await this.touchCart(cartId);

    return this.toCartResponse(await this.requireActiveCart(user.id));
  }

  async updateItemQuantity(user: AuthUser, itemId: string, quantity: number) {
    const item = await this.getOwnedCartItem(user.id, itemId);

    if (quantity <= 0) {
      await this.deleteCartItem(item.id, item.cartId);
      return this.findActive(user);
    }

    await this.prisma.$executeRaw`
      UPDATE "CartItem"
      SET "quantity" = ${quantity}, "updatedAt" = NOW()
      WHERE "id" = ${item.id};
    `;
    await this.touchCart(item.cartId);

    return this.toCartResponse(await this.requireActiveCart(user.id));
  }

  async incrementItem(user: AuthUser, itemId: string) {
    const item = await this.getOwnedCartItem(user.id, itemId);

    await this.prisma.$executeRaw`
      UPDATE "CartItem"
      SET "quantity" = "quantity" + 1, "updatedAt" = NOW()
      WHERE "id" = ${item.id};
    `;
    await this.touchCart(item.cartId);

    return this.toCartResponse(await this.requireActiveCart(user.id));
  }

  async decrementItem(user: AuthUser, itemId: string) {
    const item = await this.getOwnedCartItem(user.id, itemId);

    if (item.quantity <= 1) {
      await this.deleteCartItem(item.id, item.cartId);
      return this.findActive(user);
    }

    await this.prisma.$executeRaw`
      UPDATE "CartItem"
      SET "quantity" = "quantity" - 1, "updatedAt" = NOW()
      WHERE "id" = ${item.id};
    `;
    await this.touchCart(item.cartId);

    return this.toCartResponse(await this.requireActiveCart(user.id));
  }

  async removeItem(user: AuthUser, itemId: string) {
    const item = await this.getOwnedCartItem(user.id, itemId);
    await this.deleteCartItem(item.id, item.cartId);
    return this.findActive(user);
  }

  async clearCart(user: AuthUser) {
    await this.prisma.$executeRaw`
      DELETE FROM "Cart"
      WHERE "userId" = ${user.id};
    `;

    return { message: 'Cart cleared successfully' };
  }

  async validateActiveCart(user: AuthUser) {
    const cart = await this.getActiveCart(user.id);

    if (!cart) {
      return {
        isValid: true,
        issues: [],
        pricing: this.calculatePricing([]),
      };
    }

    const response = this.toCartResponse(cart);
    return {
      isValid: response.validation.isValid,
      issues: response.validation.issues,
      pricing: response.pricing,
      cart: response,
    };
  }

  private async getMenuItem(menuItemId: string) {
    const [item] = await this.prisma.$queryRaw<MenuItemRow[]>`
      SELECT
        mi."id",
        mi."restaurantId",
        mi."name",
        mi."image",
        mi."price",
        mi."discountedPrice",
        mi."isVeg",
        mi."isAvailable",
        r."name" AS "restaurantName",
        r."isOpen" AS "restaurantOpen"
      FROM "MenuItem" mi
      INNER JOIN "Restaurant" r ON r."id" = mi."restaurantId"
      WHERE mi."id" = ${menuItemId}
      LIMIT 1;
    `;

    return item ?? null;
  }

  private async upsertCart(userId: string, restaurantId: string) {
    const cartId = randomUUID();
    const [cart] = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO "Cart" ("id", "userId", "restaurantId", "createdAt", "updatedAt")
      VALUES (${cartId}, ${userId}, ${restaurantId}, NOW(), NOW())
      ON CONFLICT ("userId", "restaurantId")
      DO UPDATE SET "updatedAt" = NOW()
      RETURNING "id";
    `;

    return cart.id;
  }

  private async upsertCartItem(
    cartId: string,
    menuItem: MenuItemRow,
    quantity: number,
  ) {
    const cartItemId = randomUUID();

    await this.prisma.$executeRaw`
      INSERT INTO "CartItem" (
        "id",
        "cartId",
        "menuItemId",
        "quantity",
        "itemName",
        "itemImage",
        "price",
        "discountedPrice",
        "isVeg",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${cartItemId},
        ${cartId},
        ${menuItem.id},
        ${quantity},
        ${menuItem.name},
        ${menuItem.image},
        ${menuItem.price},
        ${menuItem.discountedPrice},
        ${menuItem.isVeg},
        NOW(),
        NOW()
      )
      ON CONFLICT ("cartId", "menuItemId")
      DO UPDATE SET
        "quantity" = "CartItem"."quantity" + ${quantity},
        "itemName" = ${menuItem.name},
        "itemImage" = ${menuItem.image},
        "price" = ${menuItem.price},
        "discountedPrice" = ${menuItem.discountedPrice},
        "isVeg" = ${menuItem.isVeg},
        "updatedAt" = NOW();
    `;
  }

  private async getActiveCart(userId: string): Promise<ActiveCartData | null> {
    const [cart] = await this.prisma.$queryRaw<CartRow[]>`
      SELECT
        c."id",
        c."userId",
        c."restaurantId",
        r."name" AS "restaurantName",
        (
          SELECT ri."s3Key"
          FROM "RestaurantImage" ri
          WHERE ri."restaurantId" = r."id"
          ORDER BY ri."createdAt" ASC
          LIMIT 1
        ) AS "restaurantImage",
        r."isOpen" AS "restaurantOpen",
        c."createdAt",
        c."updatedAt"
      FROM "Cart" c
      INNER JOIN "Restaurant" r ON r."id" = c."restaurantId"
      WHERE c."userId" = ${userId}
      ORDER BY c."updatedAt" DESC
      LIMIT 1;
    `;

    if (!cart) {
      return null;
    }

    const items = await this.getCartItems(cart.id);
    return { cart, items };
  }

  private async requireActiveCart(userId: string) {
    const cart = await this.getActiveCart(userId);

    if (!cart) {
      throw new NotFoundException('Cart not found');
    }

    return cart;
  }

  private getCartItems(cartId: string) {
    return this.prisma.$queryRaw<CartItemRow[]>`
      SELECT
        ci."id",
        ci."cartId",
        ci."menuItemId",
        mi."restaurantId",
        ci."itemName",
        ci."itemImage",
        ci."price",
        ci."discountedPrice",
        ci."isVeg",
        ci."quantity",
        (mi."id" IS NOT NULL) AS "liveExists",
        mi."isAvailable" AS "liveAvailable",
        mi."price" AS "livePrice",
        mi."discountedPrice" AS "liveDiscountedPrice",
        ci."createdAt",
        ci."updatedAt"
      FROM "CartItem" ci
      LEFT JOIN "MenuItem" mi ON mi."id" = ci."menuItemId"
      WHERE ci."cartId" = ${cartId}
      ORDER BY ci."createdAt" ASC;
    `;
  }

  private async getOwnedCartItem(userId: string, itemId: string) {
    const [item] = await this.prisma.$queryRaw<{
      id: string;
      cartId: string;
      quantity: number;
    }[]>`
      SELECT ci."id", ci."cartId", ci."quantity"
      FROM "CartItem" ci
      INNER JOIN "Cart" c ON c."id" = ci."cartId"
      WHERE ci."id" = ${itemId} AND c."userId" = ${userId}
      LIMIT 1;
    `;

    if (!item) {
      throw new NotFoundException('Cart item not found');
    }

    return item;
  }

  private async deleteCartItem(itemId: string, cartId: string) {
    await this.prisma.$executeRaw`
      DELETE FROM "CartItem"
      WHERE "id" = ${itemId};
    `;

    const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS "count"
      FROM "CartItem"
      WHERE "cartId" = ${cartId};
    `;

    if (Number(count) === 0) {
      await this.prisma.$executeRaw`
        DELETE FROM "Cart"
        WHERE "id" = ${cartId};
      `;
      return;
    }

    await this.touchCart(cartId);
  }

  private touchCart(cartId: string) {
    return this.prisma.$executeRaw`
      UPDATE "Cart"
      SET "updatedAt" = NOW()
      WHERE "id" = ${cartId};
    `;
  }

  private toCartResponse(data: ActiveCartData): CartResponse {
    const items = data.items.map((item) =>
      this.toCartItemResponse(item, data.cart.restaurantOpen),
    );
    const issues = items
      .filter((item) => item.status !== 'valid')
      .map<CartValidationIssue>((item) => ({
        itemId: item.id,
        menuItemId: item.menuItemId,
        status: item.status,
        message: item.message ?? 'Cart item needs attention',
        currentPrice: item.currentPrice,
        currentDiscountedPrice: item.currentDiscountedPrice,
      }));

    return {
      id: data.cart.id,
      userId: data.cart.userId,
      restaurantId: data.cart.restaurantId,
      restaurant: {
        id: data.cart.restaurantId,
        name: data.cart.restaurantName,
        image: data.cart.restaurantImage,
        isOpen: data.cart.restaurantOpen,
      },
      items,
      pricing: this.calculatePricing(
        items.filter((item) => item.status !== 'deleted'),
      ),
      validation: {
        isValid: issues.length === 0,
        issues,
      },
      createdAt: data.cart.createdAt,
      updatedAt: data.cart.updatedAt,
    };
  }

  private toCartItemResponse(
    item: CartItemRow,
    restaurantOpen: boolean,
  ): CartItemResponse {
    const currentPrice =
      item.livePrice === null ? null : this.decimalToNumber(item.livePrice);
    const currentDiscountedPrice =
      item.liveDiscountedPrice === null
        ? null
        : this.decimalToNumber(item.liveDiscountedPrice);
    const snapshotPrice = this.decimalToNumber(item.price);
    const snapshotDiscountedPrice =
      item.discountedPrice === null ? null : this.decimalToNumber(item.discountedPrice);
    const status = this.resolveItemStatus({
      restaurantOpen,
      item,
      snapshotPrice,
      snapshotDiscountedPrice,
      currentPrice,
      currentDiscountedPrice,
    });

    return {
      id: item.id,
      cartId: item.cartId,
      menuItemId: item.menuItemId,
      restaurantId: item.restaurantId ?? '',
      itemName: item.itemName,
      itemImage: item.itemImage,
      price: snapshotPrice,
      discountedPrice: snapshotDiscountedPrice,
      isVeg: item.isVeg,
      quantity: item.quantity,
      status,
      message: this.statusMessage(status),
      currentPrice,
      currentDiscountedPrice,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  private resolveItemStatus({
    restaurantOpen,
    item,
    snapshotPrice,
    snapshotDiscountedPrice,
    currentPrice,
    currentDiscountedPrice,
  }: {
    restaurantOpen: boolean;
    item: CartItemRow;
    snapshotPrice: number;
    snapshotDiscountedPrice: number | null;
    currentPrice: number | null;
    currentDiscountedPrice: number | null;
  }): CartItemValidationStatus {
    if (!item.liveExists) return 'deleted';
    if (!restaurantOpen) return 'restaurant_closed';
    if (!item.liveAvailable) return 'unavailable';
    if (
      currentPrice !== snapshotPrice ||
      currentDiscountedPrice !== snapshotDiscountedPrice
    ) {
      return 'price_changed';
    }

    return 'valid';
  }

  private statusMessage(status: CartItemValidationStatus) {
    const messages: Record<CartItemValidationStatus, string | undefined> = {
      valid: undefined,
      deleted: 'This item was removed from the restaurant menu.',
      unavailable: 'This item is currently unavailable.',
      price_changed: 'Price changed since you added this item.',
      restaurant_closed: 'Restaurant is currently closed.',
    };

    return messages[status];
  }

  private calculatePricing(
    items: Pick<CartItemResponse, 'price' | 'discountedPrice' | 'quantity'>[],
  ): CartPricing {
    const itemTotal = items.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0,
    );
    const discountedSubtotal = items.reduce(
      (sum, item) => sum + (item.discountedPrice ?? item.price) * item.quantity,
      0,
    );
    const discount = itemTotal - discountedSubtotal;
    const deliveryFee =
      discountedSubtotal === 0 || discountedSubtotal > 499 ? 0 : 39;
    const platformFee = discountedSubtotal === 0 ? 0 : 6;
    const taxes =
      discountedSubtotal === 0 ? 0 : Math.round(discountedSubtotal * 0.05);

    return {
      itemTotal,
      discountedSubtotal,
      discount,
      deliveryFee,
      platformFee,
      taxes,
      total: discountedSubtotal + deliveryFee + platformFee + taxes,
    };
  }

  private decimalToNumber(value: DecimalLike | number | string) {
    if (typeof value === 'number') {
      return value;
    }

    if (typeof value === 'string') {
      return Number(value);
    }

    return value.toNumber ? value.toNumber() : Number(value.toString());
  }
}
