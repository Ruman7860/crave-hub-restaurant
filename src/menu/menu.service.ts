import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { CreateMenuCategoryDto } from './dto/create-menu-category.dto';
import { CreateMenuItemDto } from './dto/create-menu-item.dto';
import { UpdateMenuCategoryDto } from './dto/update-menu-category.dto';
import { UpdateMenuItemDto } from './dto/update-menu-item.dto';
import {
  MenuCategoryResponse,
  MenuItemResponse,
} from './interfaces/menu-response.interface';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { UploadedFile } from '../restaurant/interfaces/uploaded-file.interface';

type SellerRestaurant = {
  id: string;
  ownerId: string;
};

type DecimalLike = {
  toNumber?: () => number;
  toString: () => string;
};

type MenuItemWithCategory = {
  id: string;
  restaurantId: string;
  categoryId: string | null;
  name: string;
  description: string | null;
  image: string | null;
  price: DecimalLike | number | string;
  discountedPrice: DecimalLike | number | string | null;
  isAvailable: boolean;
  isVeg: boolean | null;
  isBestseller: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
  category?: MenuCategoryResponse | null;
};

@Injectable()
export class MenuService {
  private readonly logger = new Logger(MenuService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async findMine(user: AuthUser, authorization?: string) {
    const restaurant = await this.getSellerRestaurant(user.id);

    const [categories, items] = await Promise.all([
      this.prisma.menuCategory.findMany({
        where: { restaurantId: restaurant.id },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.menuItem.findMany({
        where: { restaurantId: restaurant.id },
        include: { category: true },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
      }),
    ]);

    return {
      restaurantId: restaurant.id,
      categories,
      items: await Promise.all(
        items.map((item) => this.withPresignedImage(this.toMenuItemResponse(item), authorization)),
      ),
    };
  }

  async findByRestaurant(restaurantId: string, authorization?: string) {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { id: true, isVerified: true },
    });

    if (!restaurant || !restaurant.isVerified) {
      throw new NotFoundException('Restaurant not found');
    }

    const [categories, items] = await Promise.all([
      this.prisma.menuCategory.findMany({
        where: { restaurantId },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.menuItem.findMany({
        where: { restaurantId },
        include: { category: true },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'desc' }],
      }),
    ]);

    return {
      restaurantId,
      categories,
      items: await Promise.all(
        items.map((item) => this.withPresignedImage(this.toMenuItemResponse(item), authorization)),
      ),
    };
  }

  async createCategory(user: AuthUser, dto: CreateMenuCategoryDto) {
    const restaurant = await this.getSellerRestaurant(user.id);
    const displayOrder =
      dto.displayOrder ?? (await this.getNextCategoryDisplayOrder(restaurant.id));

    return this.prisma.menuCategory.create({
      data: {
        restaurantId: restaurant.id,
        name: dto.name,
        description: dto.description || null,
        displayOrder,
      },
    });
  }

  async updateCategory(id: string, user: AuthUser, dto: UpdateMenuCategoryDto) {
    const category = await this.getOwnedCategory(id, user.id);

    return this.prisma.menuCategory.update({
      where: { id: category.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description || null }
          : {}),
        ...(dto.displayOrder !== undefined
          ? { displayOrder: dto.displayOrder }
          : {}),
      },
    });
  }

  async removeCategory(id: string, user: AuthUser) {
    const category = await this.getOwnedCategory(id, user.id);
    const itemCount = await this.prisma.menuItem.count({
      where: { categoryId: category.id },
    });

    if (itemCount > 0) {
      throw new BadRequestException(
        'Move or delete menu items before deleting this category',
      );
    }

    await this.prisma.menuCategory.delete({ where: { id: category.id } });

    return { message: 'Menu category deleted successfully' };
  }

  async createItem(
    user: AuthUser,
    dto: CreateMenuItemDto,
    image?: UploadedFile,
    authorization?: string,
  ) {
    const restaurant = await this.getSellerRestaurant(user.id);
    await this.assertCategoryBelongsToRestaurant(dto.categoryId, restaurant.id);
    this.assertDiscount(dto.discountedPrice, dto.price);

    if (!image) {
      throw new BadRequestException('Menu item image is required');
    }

    const itemId = randomUUID();
    const [imageUrl, displayOrder] = await Promise.all([
      this.uploadMenuItemImage(image, user.id, restaurant.id, itemId, authorization),
      this.getNextItemDisplayOrder(restaurant.id, dto.categoryId),
    ]);

    const item = await this.prisma.menuItem.create({
      data: {
        id: itemId,
        restaurantId: restaurant.id,
        categoryId: dto.categoryId,
        name: dto.name,
        description: dto.description || null,
        image: imageUrl,
        price: dto.price,
        discountedPrice: dto.discountedPrice ?? null,
        isAvailable: dto.isAvailable ?? true,
        isVeg: dto.isVeg ?? null,
        isBestseller: dto.isBestseller ?? false,
        displayOrder,
      },
      include: { category: true },
    });

    return this.withPresignedImage(this.toMenuItemResponse(item), authorization);
  }

  async findItem(id: string, user: AuthUser, authorization?: string) {
    const item = await this.getOwnedItem(id, user.id);
    return this.withPresignedImage(this.toMenuItemResponse(item), authorization);
  }

  async updateItem(
    id: string,
    user: AuthUser,
    dto: UpdateMenuItemDto,
    image?: UploadedFile,
    authorization?: string,
  ) {
    const item = await this.getOwnedItem(id, user.id);

    if (dto.categoryId !== undefined) {
      await this.assertCategoryBelongsToRestaurant(dto.categoryId, item.restaurantId);
    }

    const nextPrice = dto.price ?? this.decimalToNumber(item.price);
    const nextDiscountedPrice =
      dto.discountedPrice !== undefined
        ? dto.discountedPrice
        : item.discountedPrice === null
          ? null
          : this.decimalToNumber(item.discountedPrice);
    this.assertDiscount(nextDiscountedPrice, nextPrice);

    const nextImage = image
      ? await this.uploadMenuItemImage(image, user.id, item.restaurantId, item.id, authorization)
      : undefined;

    const updated = await this.prisma.menuItem.update({
      where: { id: item.id },
      data: {
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description || null }
          : {}),
        ...(dto.price !== undefined ? { price: dto.price } : {}),
        ...(dto.discountedPrice !== undefined
          ? { discountedPrice: dto.discountedPrice }
          : {}),
        ...(dto.isAvailable !== undefined
          ? { isAvailable: dto.isAvailable }
          : {}),
        ...(dto.isVeg !== undefined ? { isVeg: dto.isVeg } : {}),
        ...(dto.isBestseller !== undefined
          ? { isBestseller: dto.isBestseller }
          : {}),
        ...(nextImage !== undefined ? { image: nextImage } : {}),
      },
      include: { category: true },
    });

    return this.withPresignedImage(this.toMenuItemResponse(updated), authorization);
  }

  async removeItem(id: string, user: AuthUser) {
    const item = await this.getOwnedItem(id, user.id);

    await this.prisma.menuItem.delete({ where: { id: item.id } });

    return { message: 'Menu item deleted successfully' };
  }

  private async getSellerRestaurant(ownerId: string): Promise<SellerRestaurant> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { ownerId },
      select: { id: true, ownerId: true },
    });

    if (!restaurant) {
      throw new NotFoundException('Restaurant not found');
    }

    return restaurant;
  }

  private async getOwnedCategory(id: string, ownerId: string) {
    const category = await this.prisma.menuCategory.findUnique({
      where: { id },
      include: {
        restaurant: {
          select: { ownerId: true },
        },
      },
    });

    if (!category) {
      throw new NotFoundException('Menu category not found');
    }

    if (category.restaurant.ownerId !== ownerId) {
      throw new ForbiddenException('You can only manage your own menu');
    }

    return category;
  }

  private async getOwnedItem(id: string, ownerId: string) {
    const item = await this.prisma.menuItem.findUnique({
      where: { id },
      include: {
        category: true,
        restaurant: {
          select: { ownerId: true },
        },
      },
    });

    if (!item) {
      throw new NotFoundException('Menu item not found');
    }

    if (item.restaurant.ownerId !== ownerId) {
      throw new ForbiddenException('You can only manage your own menu');
    }

    return item;
  }

  private async assertCategoryBelongsToRestaurant(
    categoryId: string | null | undefined,
    restaurantId: string,
  ) {
    if (!categoryId) {
      throw new BadRequestException('Menu item category is required');
    }

    const category = await this.prisma.menuCategory.findFirst({
      where: { id: categoryId, restaurantId },
      select: { id: true },
    });

    if (!category) {
      throw new BadRequestException('Menu category does not belong to this restaurant');
    }
  }

  private assertDiscount(discountedPrice: number | null | undefined, price: number) {
    if (discountedPrice !== null && discountedPrice !== undefined && discountedPrice > price) {
      throw new BadRequestException('Discounted price cannot be greater than price');
    }
  }

  private async getNextCategoryDisplayOrder(restaurantId: string) {
    const latest = await this.prisma.menuCategory.findFirst({
      where: { restaurantId },
      orderBy: { displayOrder: 'desc' },
      select: { displayOrder: true },
    });

    return (latest?.displayOrder ?? -1) + 1;
  }

  private async getNextItemDisplayOrder(
    restaurantId: string,
    categoryId: string,
  ) {
    const latest = await this.prisma.menuItem.findFirst({
      where: { restaurantId, categoryId },
      orderBy: { displayOrder: 'desc' },
      select: { displayOrder: true },
    });

    return (latest?.displayOrder ?? -1) + 1;
  }

  private async uploadMenuItemImage(
    file: UploadedFile,
    userId: string,
    restaurantId: string,
    menuItemId: string,
    authorization?: string,
  ) {
    this.assertImageFile(file);

    const uploadUrl = this.resolveUploadUrl();
    const formData = new FormData();
    const fileBlob = new Blob([file.buffer as BlobPart], { type: file.mimetype });
    const key = `${userId}/restaurants/${restaurantId}/menu-items/${menuItemId}.jpg`;

    formData.append('file', fileBlob, `${menuItemId}.jpg`);
    formData.append('key', key);

    const storageProvider =
      this.configService.get<string>('FILE_STORAGE_PROVIDER') ?? 'firebase';
    formData.append('provider', storageProvider);

    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: authorization ? { Authorization: authorization } : undefined,
      body: formData,
    });

    if (!response.ok) {
      this.logger.error(
        `Menu item image upload failed: ${response.status} ${response.statusText}`,
      );
      throw new InternalServerErrorException('Failed to upload menu item image');
    }

    const result = (await response.json()) as { url?: string };

    if (!result.url) {
      throw new InternalServerErrorException(
        'File upload response did not include a URL',
      );
    }

    return result.url;
  }

  private assertImageFile(file: UploadedFile) {
    if (!file.mimetype?.startsWith('image/')) {
      throw new BadRequestException('Menu item image must be an image file');
    }
  }

  private resolveUploadUrl() {
    const directUrl = this.configService.get<string>(
      'UTILS_SERVICE_FILE_UPLOAD_URL',
    );

    if (directUrl) {
      return directUrl;
    }

    const utilsServiceUrl =
      this.configService.get<string>('UTILS_SERVICE_URL') ??
      'http://localhost:4001';

    return `${utilsServiceUrl.replace(/\/$/, '')}/api/files/upload`;
  }

  private async withPresignedImage(
    item: MenuItemResponse,
    authorization?: string,
  ): Promise<MenuItemResponse> {
    if (!item.image?.startsWith('s3://')) {
      return item;
    }

    return {
      ...item,
      image: await this.resolveS3PresignedUrl(item.image, authorization),
    };
  }

  private async resolveS3PresignedUrl(
    s3Uri: string,
    authorization?: string,
  ): Promise<string> {
    const presignEndpoint = this.buildPresignEndpoint(s3Uri);

    try {
      const response = await fetch(presignEndpoint, {
        headers: authorization ? { Authorization: authorization } : {},
      });

      if (!response.ok) {
        this.logger.warn(
          `Menu item pre-sign request failed (${response.status}); returning raw S3 URI`,
        );
        return s3Uri;
      }

      const result = (await response.json()) as { url?: string };
      return result.url ?? s3Uri;
    } catch {
      this.logger.warn('Menu item pre-sign request threw; returning raw S3 URI');
      return s3Uri;
    }
  }

  private buildPresignEndpoint(key: string, expiresIn = 86400): string {
    const utilsServiceUrl =
      this.configService.get<string>('UTILS_SERVICE_URL') ??
      'http://localhost:4001';
    const base = utilsServiceUrl.replace(/\/$/, '');
    return `${base}/api/files/presign?key=${encodeURIComponent(key)}&expiresIn=${expiresIn}`;
  }

  private toMenuItemResponse(item: MenuItemWithCategory): MenuItemResponse {
    return {
      id: item.id,
      restaurantId: item.restaurantId,
      categoryId: item.categoryId,
      name: item.name,
      description: item.description,
      image: item.image,
      price: this.decimalToNumber(item.price),
      discountedPrice:
        item.discountedPrice === null
          ? null
          : this.decimalToNumber(item.discountedPrice),
      isAvailable: item.isAvailable,
      isVeg: item.isVeg,
      isBestseller: item.isBestseller,
      displayOrder: item.displayOrder,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      category: item.category ?? null,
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
