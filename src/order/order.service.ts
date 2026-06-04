import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { OrdersGateway } from '../socket/socket.gateway';
import { EventTypes } from '../rabbitmq/events/event-types';
import { CheckoutDto } from './dto/checkout.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';

type DecimalLike = {
  toNumber?: () => number;
  toString: () => string;
};

type CartRow = {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantPhone: string | null;
  isOpen: boolean;
};

type CartItemRow = {
  id: string;
  cartId: string;
  menuItemId: string;
  quantity: number;
  price: DecimalLike | number | string;
  discountedPrice: DecimalLike | number | string | null;
  isAvailable: boolean;
  name: string;
  image: string | null;
  isVeg: boolean | null;
};

type OrderRow = {
  id: string;
  userId: string;
  restaurantId: string;
  addressId: string | null;
  deliveryFullName: string | null;
  deliveryPhone: string | null;
  deliveryAddressLine1: string | null;
  deliveryAddressLine2: string | null;
  deliveryCity: string | null;
  deliveryState: string | null;
  deliveryCountry: string | null;
  deliveryPostalCode: string | null;
  deliveryLatitude: DecimalLike | number | string | null;
  deliveryLongitude: DecimalLike | number | string | null;
  restaurantName: string;
  restaurantPhone: string | null;
  paymentStatus: string;
  paymentMethod: string | null;
  paymentReferenceId: string | null;
  status: string;
  subtotal: DecimalLike | number | string;
  taxAmount: DecimalLike | number | string;
  deliveryFee: DecimalLike | number | string;
  platformFee: DecimalLike | number | string;
  discountAmount: DecimalLike | number | string;
  totalAmount: DecimalLike | number | string;
  estimatedDeliveryTime: Date | null;
  paymentExpiresAt: Date | null;
  placedAt: Date | null;
  confirmedAt: Date | null;
  preparingAt: Date | null;
  outForDeliveryAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  notes: string | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type OrderItemRow = {
  id: string;
  orderId: string;
  menuItemId: string | null;
  itemName: string;
  itemImage: string | null;
  quantity: number;
  price: DecimalLike | number | string;
  discountedPrice: DecimalLike | number | string | null;
  isVeg: boolean | null;
};

type AddressRow = {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  latitude: number;
  longitude: number;
};

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly ordersGateway: OrdersGateway,
  ) {}

  async checkout(user: AuthUser, dto: CheckoutDto) {
    console.log("DTO->", dto);
    // 1. Fetch cart with restaurant data
    const [cart] = await this.prisma.$queryRaw<CartRow[]>`
      SELECT
        c."id", c."userId", c."restaurantId",
        r."name" AS "restaurantName",
        r."phone" AS "restaurantPhone",
        r."isOpen"
      FROM "Cart" c
      INNER JOIN "Restaurant" r ON r."id" = c."restaurantId"
      WHERE c."userId" = ${user.id} AND c."restaurantId" = ${dto.restaurantId}
      LIMIT 1;
    `;

    if (!cart) {
      throw new NotFoundException('Cart not found for this restaurant');
    }

    if (!cart.isOpen) {
      throw new BadRequestException('Restaurant is currently closed');
    }

    // 3. Fetch cart items with live menu data
    const cartItems = await this.prisma.$queryRaw<CartItemRow[]>`
      SELECT
        ci."id", ci."cartId", ci."menuItemId", ci."quantity",
        mi."price", mi."discountedPrice", mi."isAvailable",
        mi."name", mi."image", mi."isVeg"
      FROM "CartItem" ci
      INNER JOIN "MenuItem" mi ON mi."id" = ci."menuItemId"
      WHERE ci."cartId" = ${cart.id};
    `;

    console.log("Cart Items => ", cartItems);

    if (cartItems.length === 0) {
      throw new BadRequestException('Cart is empty');
    }

    // 4. Validate all items available
    const unavailableItems = cartItems.filter((item) => !item.isAvailable);
    if (unavailableItems.length > 0) {
      console.log("Unavailable Items => ", unavailableItems);
      throw new BadRequestException(
        `Some items are unavailable: ${unavailableItems.map((i) => i.name).join(', ')}`,
      );
    }

    // 5. Recalculate prices from live DB data
    const itemTotal = cartItems.reduce(
      (sum, item) => sum + this.toNumber(item.price) * item.quantity,
      0,
    );
    console.log("Item Total => ", itemTotal);
    const discountedSubtotal = cartItems.reduce(
      (sum, item) =>
        sum +
        (item.discountedPrice !== null
          ? this.toNumber(item.discountedPrice)
          : this.toNumber(item.price)) *
        item.quantity,
      0,
    );
    console.log("Discounted Subtotal => ", discountedSubtotal);
    const discount = itemTotal - discountedSubtotal;
    console.log("Discount => ", discount);
    const deliveryFee =
      discountedSubtotal === 0 || discountedSubtotal > 499 ? 0 : 39;
    console.log("Delivery Fee => ", deliveryFee);
    const platformFee = discountedSubtotal === 0 ? 0 : 6;
    console.log("Platform Fee => ", platformFee);
    const taxes =
      discountedSubtotal === 0
        ? 0
        : Math.round(discountedSubtotal * 0.05);
    console.log("Taxes => ", taxes);
    const totalAmount =
      discountedSubtotal + deliveryFee + platformFee + taxes;
    console.log("Total Amount => ", totalAmount);

    // 6. Fetch address
    const [address] = await this.prisma.$queryRaw<AddressRow[]>`
      SELECT *
      FROM "Address"
      WHERE "id" = ${dto.addressId} AND "userId" = ${user.id}
      LIMIT 1;
    `;

    if (!address) {
      this.logger.log("Address not found => ", address);
      throw new NotFoundException('Delivery address not found');
    }

    this.logger.log("Address found => ", address);

    // 8. Generate orderId
    const orderId = randomUUID();
    const paymentExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    // 9. Single transaction: Insert Order, OrderItems, OutboxEvent
    const orderItemValues = cartItems
      .map((item) => {
        const itemId = randomUUID();
        const price = this.toNumber(item.price);
        const discPrice =
          item.discountedPrice !== null
            ? this.toNumber(item.discountedPrice)
            : null;
        const isVeg = item.isVeg ?? null;
        return `('${itemId}', '${orderId}', '${item.menuItemId}', '${item.name.replace(/'/g, "''")}', ${item.image ? `'${item.image.replace(/'/g, "''")}'` : 'NULL'}, ${item.quantity}, ${price}, ${discPrice !== null ? discPrice : 'NULL'}, ${isVeg !== null ? isVeg : 'NULL'})`;
      })
      .join(', ');

    const outboxId = randomUUID();
    const outboxPayload = JSON.stringify({
      orderId,
      userId: user.id,
      restaurantId: dto.restaurantId,
      totalAmount,
      items: cartItems.map((item) => ({
        menuItemId: item.menuItemId,
        name: item.name,
        quantity: item.quantity,
        price: this.toNumber(item.price),
        discountedPrice:
          item.discountedPrice !== null
            ? this.toNumber(item.discountedPrice)
            : null,
      })),
    });

    console.log("Outbox Payload => ", outboxPayload);

    await this.prisma.$executeRawUnsafe(`
      BEGIN;

      INSERT INTO "Order" (
        "id", "userId", "restaurantId", "addressId",
        "deliveryFullName", "deliveryPhone", "deliveryAddressLine1", "deliveryAddressLine2",
        "deliveryCity", "deliveryState", "deliveryCountry", "deliveryPostalCode",
        "deliveryLatitude", "deliveryLongitude",
        "restaurantName", "restaurantPhone",
        "paymentStatus", "paymentMethod", "status",
        "subtotal", "taxAmount", "deliveryFee", "platformFee", "discountAmount", "totalAmount",
        "paymentExpiresAt", "notes", "createdAt", "updatedAt"
      ) VALUES (
        '${orderId}', '${user.id}', '${dto.restaurantId}', '${dto.addressId}',
        '${address.fullName.replace(/'/g, "''")}', '${address.phone}', '${address.addressLine1.replace(/'/g, "''")}', ${address.addressLine2 ? `'${address.addressLine2.replace(/'/g, "''")}'` : 'NULL'},
        '${address.city.replace(/'/g, "''")}', '${address.state.replace(/'/g, "''")}', '${address.country.replace(/'/g, "''")}', '${address.postalCode}',
        ${address.latitude}, ${address.longitude},
        '${cart.restaurantName.replace(/'/g, "''")}', ${cart.restaurantPhone ? `'${cart.restaurantPhone}'` : 'NULL'},
        'PENDING', '${dto.paymentProvider === 'RAZORPAY' ? 'RAZORPAY' : 'STRIPE'}', 'PENDING_PAYMENT',
        ${discountedSubtotal}, ${taxes}, ${deliveryFee}, ${platformFee}, ${discount}, ${totalAmount},
        '${paymentExpiresAt.toISOString()}', ${dto.notes ? `'${dto.notes.replace(/'/g, "''")}'` : 'NULL'}, NOW(), NOW()
      );

      INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "itemName", "itemImage", "quantity", "price", "discountedPrice", "isVeg")
      VALUES ${orderItemValues};

      INSERT INTO "OutboxEvent" ("id", "eventType", "aggregateId", "payload", "status", "retryCount", "createdAt", "updatedAt")
      VALUES ('${outboxId}', '${EventTypes.ORDER_CREATED}', '${orderId}', '${outboxPayload.replace(/'/g, "''")}', 'PENDING', 0, NOW(), NOW());

      COMMIT;
    `);

    this.logger.log(`Order created: ${orderId} for user: ${user.id}`);

    // 10. Call payment service
    const paymentServiceUrl = this.configService.get<string>(
      'PAYMENT_SERVICE_URL',
    );
    const serviceToken = this.configService.get<string>(
      'INTERNAL_SERVICE_TOKEN',
    );
    const totalAmountInPaise = Math.round(totalAmount * 100);

    let paymentDetails: any = null;
    try {
      const response = await fetch(
        `${paymentServiceUrl}/internal/payments/create`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Service-Token': serviceToken!,
          },
          body: JSON.stringify({
            orderId,
            userId: user.id,
            amount: totalAmountInPaise,
            currency: 'INR',
            provider: dto.paymentProvider,
          }),
        },
      );

      if (!response.ok) {
        console.log("payment service failed")
        const errorBody = await response.text();
        this.logger.error(
          `Payment service responded with ${response.status}: ${errorBody}`,
        );
      } else {
        const data = await response.json();

        console.log(
          "payment service successful",
          JSON.stringify(data)
        );

        paymentDetails = data;
      }
    } catch (error: any) {
      this.logger.error(`Failed to call payment service: ${error.message}`);
    }

    return {
      orderId,
      paymentDetails,
    };
  }

  async getOrders(userId: string, page: number = 1, limit: number = 10) {
    const offset = (page - 1) * limit;

    const orders = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "userId" = ${userId}
      ORDER BY "createdAt" DESC
      LIMIT ${limit} OFFSET ${offset};
    `;

    const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS "count"
      FROM "Order"
      WHERE "userId" = ${userId};
    `;

    const ordersWithItems = await Promise.all(
      orders.map(async (order) => {
        const items = await this.getOrderItems(order.id);
        return { ...this.formatOrder(order), items: items.map(this.formatOrderItem) };
      }),
    );

    return {
      orders: ordersWithItems,
      pagination: {
        page,
        limit,
        total: Number(count),
        totalPages: Math.ceil(Number(count) / limit),
      },
    };
  }

  async getOrderById(userId: string, orderId: string) {
    const [order] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "id" = ${orderId} AND "userId" = ${userId}
      LIMIT 1;
    `;

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const items = await this.getOrderItems(orderId);
    return { ...this.formatOrder(order), items: items.map(this.formatOrderItem) };
  }

  async getRestaurantOrders(
    restaurantId: string,
    page: number = 1,
    limit: number = 10,
  ) {
    const offset = (page - 1) * limit;

    const orders = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "restaurantId" = ${restaurantId}
      ORDER BY "createdAt" DESC
      LIMIT ${limit} OFFSET ${offset};
    `;

    const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS "count"
      FROM "Order"
      WHERE "restaurantId" = ${restaurantId};
    `;

    const ordersWithItems = await Promise.all(
      orders.map(async (order) => {
        const items = await this.getOrderItems(order.id);
        return { ...this.formatOrder(order), items: items.map(this.formatOrderItem) };
      }),
    );

    return {
      orders: ordersWithItems,
      pagination: {
        page,
        limit,
        total: Number(count),
        totalPages: Math.ceil(Number(count) / limit),
      },
    };
  }

  async getRestaurantOrderById(restaurantId: string, orderId: string) {
    const [order] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "id" = ${orderId} AND "restaurantId" = ${restaurantId}
      LIMIT 1;
    `;

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const items = await this.getOrderItems(orderId);
    return { ...this.formatOrder(order), items: items.map(this.formatOrderItem) };
  }

  async updateOrderStatus(
    restaurantId: string,
    orderId: string,
    dto: UpdateOrderStatusDto,
  ) {
    const [order] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "id" = ${orderId} AND "restaurantId" = ${restaurantId}
      LIMIT 1;
    `;

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const validTransitions: Record<string, string[]> = {
      PLACED: ['CONFIRMED'],
      CONFIRMED: ['PREPARING'],
      PREPARING: ['READY_FOR_PICKUP'],
      READY_FOR_PICKUP: ['OUT_FOR_DELIVERY'],
      OUT_FOR_DELIVERY: ['DELIVERED'],
    };

    const allowed = validTransitions[order.status];
    if (!allowed || !allowed.includes(dto.status)) {
      throw new BadRequestException(
        `Cannot transition from ${order.status} to ${dto.status}`,
      );
    }

    const timestampField = this.getTimestampField(dto.status);
    const outboxId = randomUUID();
    const outboxPayload = JSON.stringify({
      orderId,
      restaurantId,
      userId: order.userId,
      previousStatus: order.status,
      newStatus: dto.status,
    });

    await this.prisma.$executeRawUnsafe(`
      BEGIN;

      UPDATE "Order"
      SET "status" = '${dto.status}', "${timestampField}" = NOW(), "updatedAt" = NOW()
      WHERE "id" = '${orderId}';

      INSERT INTO "OutboxEvent" ("id", "eventType", "aggregateId", "payload", "status", "retryCount", "createdAt", "updatedAt")
      VALUES ('${outboxId}', 'ORDER_STATUS_UPDATED', '${orderId}', '${outboxPayload.replace(/'/g, "''")}', 'PENDING', 0, NOW(), NOW());

      COMMIT;
    `);

    const [updatedOrder] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT * FROM "Order" WHERE "id" = ${orderId} LIMIT 1;
    `;

    const items = await this.getOrderItems(orderId);
    const orderData = {
      ...this.formatOrder(updatedOrder),
      items: items.map(this.formatOrderItem),
    };

    this.ordersGateway.emitOrderStatusUpdate(
      order.userId,
      restaurantId,
      orderData,
    );

    this.logger.log(
      `Order ${orderId} status updated: ${order.status} -> ${dto.status}`,
    );

    return orderData;
  }

  async cancelOrder(userId: string, orderId: string) {
    const [order] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT *
      FROM "Order"
      WHERE "id" = ${orderId} AND "userId" = ${userId}
      LIMIT 1;
    `;

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    if (
      order.status !== 'PENDING_PAYMENT' &&
      order.status !== 'PLACED'
    ) {
      throw new BadRequestException(
        'Order can only be cancelled when status is PENDING_PAYMENT or PLACED',
      );
    }

    const outboxId = randomUUID();
    const outboxPayload = JSON.stringify({
      orderId,
      userId,
      restaurantId: order.restaurantId,
      previousStatus: order.status,
    });

    await this.prisma.$executeRawUnsafe(`
      BEGIN;

      UPDATE "Order"
      SET "status" = 'CANCELLED', "cancelledAt" = NOW(), "updatedAt" = NOW()
      WHERE "id" = '${orderId}';

      INSERT INTO "OutboxEvent" ("id", "eventType", "aggregateId", "payload", "status", "retryCount", "createdAt", "updatedAt")
      VALUES ('${outboxId}', '${EventTypes.ORDER_CANCELLED}', '${orderId}', '${outboxPayload.replace(/'/g, "''")}', 'PENDING', 0, NOW(), NOW());

      COMMIT;
    `);

    this.ordersGateway.emitOrderCancelled(order.restaurantId, orderId);

    this.logger.log(`Order ${orderId} cancelled by user ${userId}`);

    return { message: 'Order cancelled successfully', orderId };
  }

  private async getOrderItems(orderId: string) {
    return this.prisma.$queryRaw<OrderItemRow[]>`
      SELECT *
      FROM "OrderItem"
      WHERE "orderId" = ${orderId}
      ORDER BY "itemName" ASC;
    `;
  }

  private getTimestampField(status: string): string {
    const fieldMap: Record<string, string> = {
      CONFIRMED: 'confirmedAt',
      PREPARING: 'preparingAt',
      READY_FOR_PICKUP: 'preparingAt',
      OUT_FOR_DELIVERY: 'outForDeliveryAt',
      DELIVERED: 'deliveredAt',
    };
    return fieldMap[status] || 'updatedAt';
  }

  private formatOrder(order: OrderRow) {
    return {
      ...order,
      subtotal: this.toNumber(order.subtotal),
      taxAmount: this.toNumber(order.taxAmount),
      deliveryFee: this.toNumber(order.deliveryFee),
      platformFee: this.toNumber(order.platformFee),
      discountAmount: this.toNumber(order.discountAmount),
      totalAmount: this.toNumber(order.totalAmount),
      deliveryLatitude: order.deliveryLatitude
        ? this.toNumber(order.deliveryLatitude)
        : null,
      deliveryLongitude: order.deliveryLongitude
        ? this.toNumber(order.deliveryLongitude)
        : null,
    };
  }

  private formatOrderItem = (item: OrderItemRow) => {
    return {
      ...item,
      price: this.toNumber(item.price),
      discountedPrice:
        item.discountedPrice !== null
          ? this.toNumber(item.discountedPrice)
          : null,
    };
  };

  private toNumber(value: DecimalLike | number | string): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return Number(value);
    return value.toNumber ? value.toNumber() : Number(value.toString());
  }
}
