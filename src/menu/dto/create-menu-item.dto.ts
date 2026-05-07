import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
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

export class CreateMenuItemDto {
  @IsString()
  @IsNotEmpty()
  categoryId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @Transform(optionalNumber)
  @IsNumber()
  @Min(0)
  price!: number;

  @IsOptional()
  @Transform(optionalNumber)
  @IsNumber()
  @Min(0)
  discountedPrice?: number;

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
