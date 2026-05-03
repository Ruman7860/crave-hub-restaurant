import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { RestaurantQueryDto } from './dto/restaurant-query.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { AuthUser } from './interfaces/auth-user.interface';
import { UploadedFile } from './interfaces/uploaded-file.interface';

type RestaurantLocationPayload = {
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
};

type GeoPoint = {
  latitude: number;
  longitude: number;
};

type RestaurantRow = {
  id: string;
  name: string;
  description: string | null;
  image: string | null;
  ownerId: string;
  phone: string;
  isVerified: boolean;
  formattedAddress: string | null;
  isOpen: boolean;
  createdAt: Date;
  updatedAt: Date;
  latitude: number;
  longitude: number;
  distanceMeters: number | null;
};

type RestaurantResponse = Omit<
  RestaurantRow,
  'latitude' | 'longitude' | 'formattedAddress' | 'distanceMeters'
> & {
  location: {
    latitude: number;
    longitude: number;
    formattedAddress: string | null;
  };
  distanceMeters?: number;
};

@Injectable()
export class RestaurantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {}

  async create(
    user: AuthUser,
    dto: CreateRestaurantDto,
    file?: UploadedFile,
    authorization?: string,
  ) {
    const existingRestaurant = await this.findByOwnerId(user.id);

    if (existingRestaurant) {
      throw new ConflictException('Seller already has a restaurant');
    }

    const image = file
      ? await this.uploadRestaurantImage(file, authorization, dto.name)
      : dto.image;
    const location = this.buildLocation(dto);
    const id = randomUUID();

    try {
      const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
        INSERT INTO "Restaurant" (
          "id",
          "name",
          "description",
          "image",
          "ownerId",
          "phone",
          "location",
          "formattedAddress",
          "isOpen",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          ${id},
          ${dto.name},
          ${dto.description ?? null},
          ${image ?? null},
          ${user.id},
          ${dto.phone},
          ST_SetSRID(ST_MakePoint(${location.longitude}, ${location.latitude}), 4326),
          ${location.formattedAddress ?? null},
          ${dto.isOpen ?? false},
          NOW(),
          NOW()
        )
        RETURNING ${this.restaurantSelectSql()};
      `;

      return this.toRestaurantResponse(restaurant);
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Seller already has a restaurant');
      }

      throw error;
    }
  }

  async findAll(query: RestaurantQueryDto) {
    const referencePoint = this.resolveReferencePoint(query);

    const restaurants = referencePoint
      ? await this.findRestaurantsNearPoint(query, referencePoint)
      : await this.findRestaurants(query);

    return restaurants.map((restaurant) =>
      this.toRestaurantResponse(restaurant),
    );
  }

  async findMine(user: AuthUser) {
    if (user.restaurantId) {
      const restaurant = await this.findById(user.restaurantId);
      if (!restaurant) {
        throw new NotFoundException('Restaurant not found');
      }
      return restaurant;
    }

    const restaurant = await this.findByOwnerId(user.id);

    if (!restaurant) {
      throw new NotFoundException('Restaurant not found');
    }

    const payload = { ...user, restaurantId: restaurant.id };
    // `exp` and `iat` will be included in `user` from the previous token if we just spread it,
    // but JwtService.signAsync by default adds its own if not provided, or uses what's there.
    // If the original token had them, they might conflict or be preserved. Let's omit them to be safe.
    const { iat, exp, ...cleanPayload } = payload as any;

    const token = await this.jwtService.signAsync(cleanPayload);

    return {
      restaurant,
      accessToken: token,
    };
  }

  async findOne(id: string) {
    const restaurant = await this.findById(id);

    if (!restaurant) {
      throw new NotFoundException('Restaurant not found');
    }

    return restaurant;
  }

  async update(
    id: string,
    user: AuthUser,
    dto: UpdateRestaurantDto,
    file?: UploadedFile,
    authorization?: string,
  ) {
    const restaurant = await this.findOne(id);

    if (restaurant.ownerId !== user.id) {
      throw new ForbiddenException('You can only update your own restaurant');
    }

    const image = file
      ? await this.uploadRestaurantImage(file, authorization, dto.name)
      : dto.image;
    const location = this.hasLocationUpdate(dto)
      ? this.buildLocation(dto, restaurant.location)
      : undefined;

    const [updatedRestaurant] = location
      ? await this.prisma.$queryRaw<RestaurantRow[]>`
          UPDATE "Restaurant"
          SET
            "name" = COALESCE(${dto.name ?? null}, "name"),
            "description" = COALESCE(${dto.description ?? null}, "description"),
            "image" = COALESCE(${image ?? null}, "image"),
            "phone" = COALESCE(${dto.phone ?? null}, "phone"),
            "location" = ST_SetSRID(ST_MakePoint(${location.longitude}, ${location.latitude}), 4326),
            "formattedAddress" = ${location.formattedAddress ?? null},
            "isOpen" = COALESCE(${dto.isOpen ?? null}, "isOpen"),
            "updatedAt" = NOW()
          WHERE "id" = ${id}
          RETURNING ${this.restaurantSelectSql()};
        `
      : await this.prisma.$queryRaw<RestaurantRow[]>`
          UPDATE "Restaurant"
          SET
            "name" = COALESCE(${dto.name ?? null}, "name"),
            "description" = COALESCE(${dto.description ?? null}, "description"),
            "image" = COALESCE(${image ?? null}, "image"),
            "phone" = COALESCE(${dto.phone ?? null}, "phone"),
            "isOpen" = COALESCE(${dto.isOpen ?? null}, "isOpen"),
            "updatedAt" = NOW()
          WHERE "id" = ${id}
          RETURNING ${this.restaurantSelectSql()};
        `;

    return this.toRestaurantResponse(updatedRestaurant);
  }

  async remove(id: string, user: AuthUser) {
    const restaurant = await this.findOne(id);

    if (restaurant.ownerId !== user.id) {
      throw new ForbiddenException('You can only delete your own restaurant');
    }

    await this.prisma.$executeRaw`
      DELETE FROM "Restaurant"
      WHERE "id" = ${id};
    `;

    return { message: 'Restaurant deleted successfully' };
  }

  private buildLocation(
    dto: RestaurantLocationPayload,
    previousLocation?: RestaurantResponse['location'],
  ) {
    const latitude = dto.latitude ?? previousLocation?.latitude;
    const longitude = dto.longitude ?? previousLocation?.longitude;

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new BadRequestException(
        'Valid latitude and longitude are required',
      );
    }

    return {
      latitude,
      longitude,
      formattedAddress:
        dto.formattedAddress ?? previousLocation?.formattedAddress ?? null,
    };
  }

  private hasLocationUpdate(dto: UpdateRestaurantDto) {
    return (
      dto.latitude !== undefined ||
      dto.longitude !== undefined ||
      dto.formattedAddress !== undefined
    );
  }

  private resolveReferencePoint(query: RestaurantQueryDto): GeoPoint | null {
    const hasLatitude = query.latitude !== undefined;
    const hasLongitude = query.longitude !== undefined;
    const hasGeoQuery =
      hasLatitude || hasLongitude || query.radiusKm !== undefined;

    if (!hasGeoQuery) {
      return null;
    }

    const latitude = query.latitude;
    const longitude = query.longitude;

    if (latitude === undefined || longitude === undefined) {
      throw new BadRequestException(
        'Both latitude and longitude are required for geospatial queries',
      );
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new BadRequestException(
        'Valid latitude and longitude are required',
      );
    }

    if (query.radiusKm !== undefined && query.radiusKm <= 0) {
      throw new BadRequestException('radiusKm must be greater than 0');
    }

    return {
      latitude,
      longitude,
    };
  }

  private findRestaurants(query: RestaurantQueryDto) {
    return query.isOpen === undefined
      ? this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql()}
          FROM "Restaurant"
          ORDER BY "createdAt" DESC;
        `
      : this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql()}
          FROM "Restaurant"
          WHERE "isOpen" = ${query.isOpen}
          ORDER BY "createdAt" DESC;
        `;
  }

  private findRestaurantsNearPoint(
    query: RestaurantQueryDto,
    referencePoint: GeoPoint,
  ) {
    if (query.radiusKm === undefined) {
      return query.isOpen === undefined
        ? this.prisma.$queryRaw<RestaurantRow[]>`
            SELECT ${this.restaurantSelectSql(referencePoint)}
            FROM "Restaurant"
            ORDER BY "distanceMeters" ASC, "createdAt" DESC;
          `
        : this.prisma.$queryRaw<RestaurantRow[]>`
            SELECT ${this.restaurantSelectSql(referencePoint)}
            FROM "Restaurant"
            WHERE "isOpen" = ${query.isOpen}
            ORDER BY "distanceMeters" ASC, "createdAt" DESC;
          `;
    }

    const radiusMeters = query.radiusKm * 1000;

    return query.isOpen === undefined
      ? this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql(referencePoint)}
          FROM "Restaurant"
          WHERE ST_DWithin(
            "location"::geography,
            ST_SetSRID(ST_MakePoint(${referencePoint.longitude}, ${referencePoint.latitude}), 4326)::geography,
            ${radiusMeters}
          )
          ORDER BY "distanceMeters" ASC, "createdAt" DESC;
        `
      : this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql(referencePoint)}
          FROM "Restaurant"
          WHERE
            "isOpen" = ${query.isOpen}
            AND ST_DWithin(
              "location"::geography,
              ST_SetSRID(ST_MakePoint(${referencePoint.longitude}, ${referencePoint.latitude}), 4326)::geography,
              ${radiusMeters}
            )
          ORDER BY "distanceMeters" ASC, "createdAt" DESC;
        `;
  }

  private async uploadRestaurantImage(
    file: UploadedFile,
    authorization?: string,
    restaurantName?: string,
  ) {
    const uploadUrl = this.resolveUploadUrl();
    const formData = new FormData();
    const fileBlob = new Blob([file.buffer as BlobPart], {
      type: file.mimetype,
    });

    formData.append('file', fileBlob, file.originalname);
    formData.append('folder', 'restaurants');
    formData.append('makePublic', 'true');

    if (restaurantName) {
      formData.append('fileName', restaurantName);
    }

    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: authorization ? { Authorization: authorization } : undefined,
      body: formData,
    });

    if (!response.ok) {
      throw new InternalServerErrorException(
        'Failed to upload restaurant image',
      );
    }

    const result = (await response.json()) as { url?: string };

    if (!result.url) {
      throw new InternalServerErrorException(
        'File upload response did not include a URL',
      );
    }

    return result.url;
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
      'http://localhost:4002';

    return `${utilsServiceUrl.replace(/\/$/, '')}/api/files/upload`;
  }

  private isUniqueConstraintError(error: unknown) {
    const prismaRawError = error as { code?: string; meta?: { code?: string } };

    return (
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002') ||
      prismaRawError.meta?.code === '23505' ||
      prismaRawError.code === '23505'
    );
  }

  private restaurantSelectSql(referencePoint?: GeoPoint) {
    return Prisma.sql`
      "id",
      "name",
      "description",
      "image",
      "ownerId",
      "phone",
      "isVerified",
      "formattedAddress",
      "isOpen",
      "createdAt",
      "updatedAt",
      ST_Y("location"::geometry) AS "latitude",
      ST_X("location"::geometry) AS "longitude",
      ${
        referencePoint
          ? Prisma.sql`
              ST_Distance(
                "location"::geography,
                ST_SetSRID(ST_MakePoint(${referencePoint.longitude}, ${referencePoint.latitude}), 4326)::geography
              ) AS "distanceMeters"
            `
          : Prisma.sql`NULL::double precision AS "distanceMeters"`
      }
    `;
  }

  private async findById(id: string) {
    const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
      SELECT ${this.restaurantSelectSql()}
      FROM "Restaurant"
      WHERE "id" = ${id}
      LIMIT 1;
    `;

    return restaurant ? this.toRestaurantResponse(restaurant) : null;
  }

  private async findByOwnerId(ownerId: string) {
    const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
      SELECT ${this.restaurantSelectSql()}
      FROM "Restaurant"
      WHERE "ownerId" = ${ownerId}
      LIMIT 1;
    `;

    return restaurant ? this.toRestaurantResponse(restaurant) : null;
  }

  private toRestaurantResponse(row: RestaurantRow): RestaurantResponse {
    const {
      latitude,
      longitude,
      formattedAddress,
      distanceMeters,
      ...restaurant
    } = row;

    return {
      ...restaurant,
      location: {
        latitude,
        longitude,
        formattedAddress,
      },
      ...(distanceMeters === null ? {} : { distanceMeters }),
    };
  }
}
