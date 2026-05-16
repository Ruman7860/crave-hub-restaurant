import { Transform } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional } from 'class-validator';

const optionalNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return Number(value);
};

export class RestaurantQueryDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') {
      return value;
    }

    return value === 'true';
  })
  @IsBoolean()
  isOpen?: boolean;

  @IsOptional()
  @Transform(optionalNumber)
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @Transform(optionalNumber)
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @Transform(optionalNumber)
  @IsNumber()
  radiusKm?: number;

  @IsOptional()
  search?: String;
}