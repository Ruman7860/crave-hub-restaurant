import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { OrderService } from './order.service';
import { CheckoutDto } from './dto/checkout.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { PrismaService } from 'prisma/prisma.service';
import { NotFoundException } from '@nestjs/common';

@Controller('api')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrderController {
  constructor(
    private readonly orderService: OrderService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('checkout')
  @Roles('CUSTOMER')
  checkout(@CurrentUser() user: AuthUser, @Body() dto: CheckoutDto) {
    return this.orderService.checkout(user, dto);
  }

  @Get('orders')
  @Roles('CUSTOMER')
  getOrders(
    @CurrentUser() user: AuthUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.orderService.getOrders(
      user.id,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 10,
    );
  }

  @Get('orders/restaurant')
  @Roles('SELLER')
  async getRestaurantOrders(
    @CurrentUser() user: AuthUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const restaurantId = await this.resolveRestaurantId(user.id);
    return this.orderService.getRestaurantOrders(
      restaurantId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 10,
    );
  }

  @Get('orders/restaurant/:id')
  @Roles('SELLER')
  async getRestaurantOrderById(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
  ) {
    const restaurantId = await this.resolveRestaurantId(user.id);
    return this.orderService.getRestaurantOrderById(restaurantId, orderId);
  }

  @Patch('orders/:id/status')
  @Roles('SELLER')
  async updateOrderStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    const restaurantId = await this.resolveRestaurantId(user.id);
    return this.orderService.updateOrderStatus(restaurantId, orderId, dto);
  }

  @Get('orders/:id')
  @Roles('CUSTOMER')
  getOrderById(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
  ) {
    return this.orderService.getOrderById(user.id, orderId);
  }

  @Post('orders/:id/cancel')
  @Roles('CUSTOMER')
  cancelOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
  ) {
    return this.orderService.cancelOrder(user.id, orderId);
  }

  private async resolveRestaurantId(ownerId: string): Promise<string> {
    const [restaurant] = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "Restaurant"
      WHERE "ownerId" = ${ownerId}
      LIMIT 1;
    `;

    if (!restaurant) {
      throw new NotFoundException(
        'No restaurant found for this seller',
      );
    }

    return restaurant.id;
  }
}
