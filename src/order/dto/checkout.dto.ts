import { IsString, IsNotEmpty, IsOptional, IsIn } from 'class-validator';

export class CheckoutDto {
  @IsString()
  @IsNotEmpty()
  restaurantId: string;

  @IsString()
  @IsNotEmpty()
  addressId: string;

  @IsString()
  @IsIn(['RAZORPAY', 'STRIPE'])
  paymentProvider: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
