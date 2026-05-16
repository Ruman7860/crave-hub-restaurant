import { Transform } from 'class-transformer';
import { IsNumber, Min } from 'class-validator';

export class UpdateCartItemDto {
  @Transform(({ value }) => Number(value))
  @IsNumber()
  @Min(0)
  quantity!: number;
}
