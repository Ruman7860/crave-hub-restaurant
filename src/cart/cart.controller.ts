import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { CartService } from './cart.service';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemDto } from './dto/update-cart-item.dto';

@Controller('api/cart')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('CUSTOMER')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  findActive(@CurrentUser() user: AuthUser) {
    return this.cartService.findActive(user);
  }

  @Post('items')
  addItem(@CurrentUser() user: AuthUser, @Body() payload: AddCartItemDto) {
    return this.cartService.addItem(user, payload);
  }

  @Patch('items/:id')
  updateItem(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() payload: UpdateCartItemDto,
  ) {
    return this.cartService.updateItemQuantity(user, id, payload.quantity);
  }

  @Post('items/:id/increment')
  incrementItem(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.cartService.incrementItem(user, id);
  }

  @Post('items/:id/decrement')
  decrementItem(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.cartService.decrementItem(user, id);
  }

  @Delete('items/:id')
  removeItem(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.cartService.removeItem(user, id);
  }

  @Delete()
  clear(@CurrentUser() user: AuthUser) {
    return this.cartService.clearCart(user);
  }

  @Post('validate')
  validate(@CurrentUser() user: AuthUser) {
    return this.cartService.validateActiveCart(user);
  }
}
