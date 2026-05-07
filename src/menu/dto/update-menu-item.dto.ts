import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

const optionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  return value === 'true';
};

const optionalNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return Number(value);
};

const optionalNumberOrNull = ({ value }: { value: unknown }) => {
  if (value === undefined) {
    return undefined;
  }

  if (value === null || value === '') {
    return null;
  }

  return Number(value);
};

const optionalStringOrNull = ({ value }: { value: unknown }) => {
  if (value === undefined) {
    return undefined;
  }

  return value;
};

export class UpdateMenuItemDto {
  @IsOptional()
  @Transform(optionalStringOrNull)
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @Transform(optionalNumber)
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @Transform(optionalNumberOrNull)
  @IsNumber()
  @Min(0)
  discountedPrice?: number | null;

  @IsOptional()
  @Transform(optionalBoolean)
  @IsBoolean()
  isAvailable?: boolean;

  @IsOptional()
  @Transform(optionalBoolean)
  @IsBoolean()
  isVeg?: boolean;

  @IsOptional()
  @Transform(optionalBoolean)
  @IsBoolean()
  isBestseller?: boolean;

}
