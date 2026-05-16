import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  images: string[];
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
  private readonly logger = new Logger(RestaurantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) { }

  async create(
    user: AuthUser,
    dto: CreateRestaurantDto,
    files: UploadedFile[],
    authorization?: string,
  ) {
    const existingRestaurant = await this.findByOwnerId(user.id);

    if (existingRestaurant) {
      throw new ConflictException('Seller already has a restaurant');
    }

    const restaurantId = randomUUID();

    const imagesMetadata = files.length
      ? await this.uploadRestaurantImages(files, user.id, restaurantId, authorization)
      : [];

    const location = this.buildLocation(dto);

    try {
      const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
        INSERT INTO "Restaurant" (
          "id",
          "name",
          "description",
          "ownerId",
          "phone",
          "location",
          "formattedAddress",
          "isOpen",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          ${restaurantId},
          ${dto.name},
          ${dto.description ?? null},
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

      if (imagesMetadata.length > 0) {
        await this.prisma.restaurantImage.createMany({
          data: imagesMetadata.map((i) => ({
            id: i.imageId,
            restaurantId,
            s3Key: i.s3Key,
            fileName: i.fileName,
            mimeType: i.mimeType,
            size: i.size,
          })),
        });
      }

      restaurant.images = imagesMetadata.map((i) => i.s3Key);

      return this.withPresignedImages(
        this.toRestaurantResponse(restaurant),
        authorization,
      );
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Seller already has a restaurant');
      }

      throw error;
    }
  }

  async findAll(query: RestaurantQueryDto, authorization?: string) {
    const referencePoint = this.resolveReferencePoint(query);

    const restaurants = referencePoint
      ? await this.findRestaurantsNearPoint(query, referencePoint)
      : await this.findRestaurants(query);

    const responses = restaurants.map((r) => this.toRestaurantResponse(r));

    return Promise.all(
      responses.map((r) => this.withPresignedImages(r, authorization)),
    );
  }

  async findMine(user: AuthUser, authorization?: string) {
    const restaurant = await this.findByOwnerId(user.id, authorization);

    if (!restaurant) {
      throw new NotFoundException('Restaurant not found');
    }

    return restaurant;
  }

  async findOne(id: string, authorization?: string) {
    const restaurant = await this.findById(id, authorization);

    if (!restaurant) {
      throw new NotFoundException('Restaurant not found');
    }

    return restaurant;
  }

  async update(
    id: string,
    user: AuthUser,
    dto: UpdateRestaurantDto,
    files: UploadedFile[],
    authorization?: string,
  ) {
    const restaurant = await this.findOne(id, authorization);

    if (restaurant.ownerId !== user.id) {
      throw new ForbiddenException('You can only update your own restaurant');
    }

    // Upload new images
    const imagesMetadata = files.length
      ? await this.uploadRestaurantImages(files, user.id, id, authorization)
      : [];

    const location = this.hasLocationUpdate(dto)
      ? this.buildLocation(dto, restaurant.location)
      : undefined;

    const [updatedRestaurant] = location
      ? await this.prisma.$queryRaw<RestaurantRow[]>`
          UPDATE "Restaurant"
          SET
            "name" = COALESCE(${dto.name ?? null}, "name"),
            "description" = COALESCE(${dto.description ?? null}, "description"),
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
            "phone" = COALESCE(${dto.phone ?? null}, "phone"),
            "isOpen" = COALESCE(${dto.isOpen ?? null}, "isOpen"),
            "updatedAt" = NOW()
          WHERE "id" = ${id}
          RETURNING ${this.restaurantSelectSql()};
        `;

    if (imagesMetadata.length > 0) {
      await this.prisma.restaurantImage.createMany({
        data: imagesMetadata.map((i) => ({
          id: i.imageId,
          restaurantId: id,
          s3Key: i.s3Key,
          fileName: i.fileName,
          mimeType: i.mimeType,
          size: i.size,
        })),
      });
      updatedRestaurant.images = [...(updatedRestaurant.images ?? []), ...imagesMetadata.map((i) => i.s3Key)];
    }

    return this.withPresignedImages(
      this.toRestaurantResponse(updatedRestaurant),
      authorization,
    );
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

  // ─── Location helpers ─────────────────────────────────────────────────────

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
    const hasGeoQuery =
      query.latitude !== undefined ||
      query.longitude !== undefined ||
      query.radiusKm !== undefined;

    if (!hasGeoQuery) {
      return null;
    }

    const { latitude, longitude } = query;

    if (latitude === undefined || longitude === undefined) {
      throw new BadRequestException(
        'Both latitude and longitude are required for geospatial queries',
      );
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new BadRequestException('Valid latitude and longitude are required');
    }

    if (query.radiusKm !== undefined && query.radiusKm <= 0) {
      throw new BadRequestException('radiusKm must be greater than 0');
    }

    return { latitude, longitude };
  }

  // ─── Query helpers ────────────────────────────────────────────────────────

  private findRestaurants(query: RestaurantQueryDto) {
    return query.isOpen === undefined
      ? this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql()}
          FROM "Restaurant"
          WHERE "isVerified" = true
          ${
            query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
          }
          ORDER BY "createdAt" DESC;
        `
      : this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql()}
          FROM "Restaurant"
          WHERE "isOpen" = ${query.isOpen} AND "isVerified" = true
          ${
            query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
          }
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
            WHERE 
              "isVerified" = true
              ${
                query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
              }

            ORDER BY "distanceMeters" ASC, "createdAt" DESC;
          `
        : this.prisma.$queryRaw<RestaurantRow[]>`
            SELECT ${this.restaurantSelectSql(referencePoint)}
            FROM "Restaurant"
            WHERE "isOpen" = ${query.isOpen} AND "isVerified" = true               
            ${
              query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
            }
            ORDER BY "distanceMeters" ASC, "createdAt" DESC;
          `;
    }

    const radiusMeters = query.radiusKm * 1000;

    return query.isOpen === undefined
      ? this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql(referencePoint)}
          FROM "Restaurant"
          WHERE             
          ST_DWithin(
            "location"::geography,
            ST_SetSRID(ST_MakePoint(${referencePoint.longitude}, ${referencePoint.latitude}), 4326)::geography,
            ${radiusMeters}
          )
          ${
            query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
          }
          ORDER BY "distanceMeters" ASC, "createdAt" DESC;
        `
      : this.prisma.$queryRaw<RestaurantRow[]>`
          SELECT ${this.restaurantSelectSql(referencePoint)}
          FROM "Restaurant"
          WHERE
            "isOpen" = ${query.isOpen}
            ${
              query.search ? Prisma.sql` AND "name" ILIKE ${`%${query.search}%`}` : Prisma.empty
            }
            AND ST_DWithin(
              "location"::geography,
              ST_SetSRID(ST_MakePoint(${referencePoint.longitude}, ${referencePoint.latitude}), 4326)::geography,
              ${radiusMeters}
            )
          ORDER BY "distanceMeters" ASC, "createdAt" DESC;
        `;
  }

  // ─── Upload helpers ───────────────────────────────────────────────────────

  /**
   * Uploads multiple files in parallel and returns their metadata.
   */
  private async uploadRestaurantImages(
    files: UploadedFile[],
    userId: string,
    restaurantId: string,
    authorization?: string,
  ) {
    return Promise.all(
      files.map((file) =>
        this.uploadRestaurantImage(file, userId, restaurantId, authorization),
      ),
    );
  }

  /**
   * Uploads a single file to utils-service and returns the metadata for the DB.
   */
  private async uploadRestaurantImage(
    file: UploadedFile,
    userId: string,
    restaurantId: string,
    authorization?: string,
  ) {
    const uploadUrl = this.resolveUploadUrl();
    const formData = new FormData();
    const fileBlob = new Blob([file.buffer as BlobPart], { type: file.mimetype });

    const imageId = randomUUID();
    const extMatch = file.originalname?.match(/\.([^.]+)$/);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    const key = `${userId}/restaurants/${restaurantId}/images/${imageId}${ext}`;

    formData.append('file', fileBlob, file.originalname);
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
      this.logger.error(`Upload failed: ${response.status} ${response.statusText}`);
      throw new InternalServerErrorException('Failed to upload restaurant image');
    }

    const result = (await response.json()) as { url?: string };

    if (!result.url) {
      throw new InternalServerErrorException(
        'File upload response did not include a URL',
      );
    }

    return {
      imageId,
      s3Key: result.url,
      fileName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
    };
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

  // ─── Presigned URL helpers ────────────────────────────────────────────────

  /**
   * Replaces any s3:// URIs in the images array with fresh presigned HTTPS URLs.
   * Firebase or plain HTTP URLs pass through unchanged.
   */
  private async withPresignedImages(
    restaurant: RestaurantResponse,
    authorization?: string,
  ): Promise<RestaurantResponse> {
    const images = await Promise.all(
      (restaurant.images ?? []).map((url) =>
        url.startsWith('s3://')
          ? this.resolveS3PresignedUrl(url, authorization)
          : url,
      ),
    );

    return { ...restaurant, images };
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
          `Pre-sign request failed (${response.status}); returning raw S3 URI`,
        );
        return s3Uri;
      }

      const result = (await response.json()) as { url?: string };
      return result.url ?? s3Uri;
    } catch {
      this.logger.warn('Pre-sign request threw; returning raw S3 URI');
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

  // ─── DB helpers ───────────────────────────────────────────────────────────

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
      (
        SELECT COALESCE(ARRAY_AGG("s3Key"), '{}')
        FROM "RestaurantImage"
        WHERE "RestaurantImage"."restaurantId" = "Restaurant"."id"
      ) AS "images",
      "ownerId",
      "phone",
      "isVerified",
      "formattedAddress",
      "isOpen",
      "createdAt",
      "updatedAt",
      ST_Y("location"::geometry) AS "latitude",
      ST_X("location"::geometry) AS "longitude",
      ${referencePoint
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

  private async findById(id: string, authorization?: string) {
    const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
      SELECT ${this.restaurantSelectSql()}
      FROM "Restaurant"
      WHERE "id" = ${id}
      LIMIT 1;
    `;

    return restaurant
      ? this.withPresignedImages(this.toRestaurantResponse(restaurant), authorization)
      : null;
  }

  private async findByOwnerId(ownerId: string, authorization?: string) {
    const [restaurant] = await this.prisma.$queryRaw<RestaurantRow[]>`
      SELECT ${this.restaurantSelectSql()}
      FROM "Restaurant"
      WHERE "ownerId" = ${ownerId}
      LIMIT 1;
    `;

    return restaurant
      ? this.withPresignedImages(this.toRestaurantResponse(restaurant), authorization)
      : null;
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
