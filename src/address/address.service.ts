import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { CreateAddressDto } from './dto/create-address.dto';
import { UpdateAddressDto } from './dto/update-address.dto';

type AddressRow = {
  id: string;
  userId: string;
  label: string | null;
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
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class AddressService {
  private readonly logger = new Logger(AddressService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, dto: CreateAddressDto) {
    const id = randomUUID();

    if (dto.isDefault) {
      await this.prisma.$executeRaw`
        UPDATE "Address"
        SET "isDefault" = false, "updatedAt" = NOW()
        WHERE "userId" = ${userId} AND "isDefault" = true;
      `;
    }

    const [address] = await this.prisma.$queryRaw<AddressRow[]>`
      INSERT INTO "Address" (
        "id", "userId", "label", "fullName", "phone",
        "addressLine1", "addressLine2", "city", "state",
        "country", "postalCode", "latitude", "longitude",
        "isDefault", "createdAt", "updatedAt"
      )
      VALUES (
        ${id}, ${userId}, ${dto.label ?? null}, ${dto.fullName}, ${dto.phone},
        ${dto.addressLine1}, ${dto.addressLine2 ?? null}, ${dto.city}, ${dto.state},
        ${dto.country}, ${dto.postalCode}, ${dto.latitude}, ${dto.longitude},
        ${dto.isDefault ?? false}, NOW(), NOW()
      )
      RETURNING *;
    `;

    this.logger.log(`Address created: ${id} for user: ${userId}`);
    return address;
  }

  async findAll(userId: string) {
    const addresses = await this.prisma.$queryRaw<AddressRow[]>`
      SELECT *
      FROM "Address"
      WHERE "userId" = ${userId}
      ORDER BY "isDefault" DESC, "createdAt" DESC;
    `;

    return addresses;
  }

  async findById(userId: string, id: string) {
    const [address] = await this.prisma.$queryRaw<AddressRow[]>`
      SELECT *
      FROM "Address"
      WHERE "id" = ${id} AND "userId" = ${userId}
      LIMIT 1;
    `;

    if (!address) {
      throw new NotFoundException('Address not found');
    }

    return address;
  }

  async update(userId: string, id: string, dto: UpdateAddressDto) {
    await this.findById(userId, id);

    if (dto.isDefault === true) {
      await this.prisma.$executeRaw`
        UPDATE "Address"
        SET "isDefault" = false, "updatedAt" = NOW()
        WHERE "userId" = ${userId} AND "isDefault" = true AND "id" != ${id};
      `;
    }

    const setClauses: string[] = [];
    const values: any[] = [];

    if (dto.label !== undefined) {
      setClauses.push(`"label" = $${values.length + 1}`);
      values.push(dto.label);
    }
    if (dto.fullName !== undefined) {
      setClauses.push(`"fullName" = $${values.length + 1}`);
      values.push(dto.fullName);
    }
    if (dto.phone !== undefined) {
      setClauses.push(`"phone" = $${values.length + 1}`);
      values.push(dto.phone);
    }
    if (dto.addressLine1 !== undefined) {
      setClauses.push(`"addressLine1" = $${values.length + 1}`);
      values.push(dto.addressLine1);
    }
    if (dto.addressLine2 !== undefined) {
      setClauses.push(`"addressLine2" = $${values.length + 1}`);
      values.push(dto.addressLine2);
    }
    if (dto.city !== undefined) {
      setClauses.push(`"city" = $${values.length + 1}`);
      values.push(dto.city);
    }
    if (dto.state !== undefined) {
      setClauses.push(`"state" = $${values.length + 1}`);
      values.push(dto.state);
    }
    if (dto.country !== undefined) {
      setClauses.push(`"country" = $${values.length + 1}`);
      values.push(dto.country);
    }
    if (dto.postalCode !== undefined) {
      setClauses.push(`"postalCode" = $${values.length + 1}`);
      values.push(dto.postalCode);
    }
    if (dto.latitude !== undefined) {
      setClauses.push(`"latitude" = $${values.length + 1}`);
      values.push(dto.latitude);
    }
    if (dto.longitude !== undefined) {
      setClauses.push(`"longitude" = $${values.length + 1}`);
      values.push(dto.longitude);
    }
    if (dto.isDefault !== undefined) {
      setClauses.push(`"isDefault" = $${values.length + 1}`);
      values.push(dto.isDefault);
    }

    if (setClauses.length === 0) {
      return this.findById(userId, id);
    }

    setClauses.push(`"updatedAt" = NOW()`);

    const setString = setClauses.join(', ');
    const query = `UPDATE "Address" SET ${setString} WHERE "id" = $${values.length + 1} AND "userId" = $${values.length + 2} RETURNING *`;
    values.push(id, userId);

    const result = await this.prisma.$queryRawUnsafe<AddressRow[]>(
      query,
      ...values,
    );

    this.logger.log(`Address updated: ${id}`);
    return result[0];
  }

  async remove(userId: string, id: string) {
    await this.findById(userId, id);

    await this.prisma.$executeRaw`
      DELETE FROM "Address"
      WHERE "id" = ${id} AND "userId" = ${userId};
    `;

    this.logger.log(`Address deleted: ${id}`);
    return { message: 'Address deleted successfully' };
  }

  async setDefault(userId: string, id: string) {
    await this.findById(userId, id);

    await this.prisma.$executeRaw`
      UPDATE "Address"
      SET "isDefault" = false, "updatedAt" = NOW()
      WHERE "userId" = ${userId} AND "isDefault" = true;
    `;

    const [address] = await this.prisma.$queryRaw<AddressRow[]>`
      UPDATE "Address"
      SET "isDefault" = true, "updatedAt" = NOW()
      WHERE "id" = ${id} AND "userId" = ${userId}
      RETURNING *;
    `;

    this.logger.log(`Address ${id} set as default for user: ${userId}`);
    return address;
  }
}
