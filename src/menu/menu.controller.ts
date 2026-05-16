import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../restaurant/interfaces/auth-user.interface';
import { UploadedFile as UploadedFileModel } from '../restaurant/interfaces/uploaded-file.interface';
import { CreateMenuCategoryDto } from './dto/create-menu-category.dto';
import { CreateMenuItemDto } from './dto/create-menu-item.dto';
import { UpdateMenuCategoryDto } from './dto/update-menu-category.dto';
import { UpdateMenuItemDto } from './dto/update-menu-item.dto';
import { MenuService } from './menu.service';

@Controller('api/menu')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MenuController {
  constructor(private readonly menuService: MenuService) {}

  @Get()
  @Roles('SELLER')
  findMine(
    @CurrentUser() user: AuthUser,
    @Headers('authorization') authorization?: string,
  ) {
    return this.menuService.findMine(user, authorization);
  }

  @Get('restaurant/:restaurantId')
  @Roles('CUSTOMER', 'SELLER')
  findByRestaurant(
    @Param('restaurantId') restaurantId: string,
    @Headers('authorization') authorization?: string,
  ) {
    return this.menuService.findByRestaurant(restaurantId, authorization);
  }

  @Post('categories')
  @Roles('SELLER')
  createCategory(
    @CurrentUser() user: AuthUser,
    @Body() payload: CreateMenuCategoryDto,
  ) {
    return this.menuService.createCategory(user, payload);
  }

  @Patch('categories/:id')
  @Roles('SELLER')
  updateCategory(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() payload: UpdateMenuCategoryDto,
  ) {
    return this.menuService.updateCategory(id, user, payload);
  }

  @Delete('categories/:id')
  @Roles('SELLER')
  removeCategory(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.menuService.removeCategory(id, user);
  }

  @Post('items')
  @Roles('SELLER')
  @UseInterceptors(FileInterceptor('image'))
  createItem(
    @CurrentUser() user: AuthUser,
    @Body() payload: CreateMenuItemDto,
    @UploadedFile() image?: UploadedFileModel,
    @Headers('authorization') authorization?: string,
  ) {
    return this.menuService.createItem(user, payload, image, authorization);
  }

  @Get('items/:id')
  @Roles('SELLER')
  findItem(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Headers('authorization') authorization?: string,
  ) {
    return this.menuService.findItem(id, user, authorization);
  }

  @Patch('items/:id')
  @Roles('SELLER')
  @UseInterceptors(FileInterceptor('image'))
  updateItem(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() payload: UpdateMenuItemDto,
    @UploadedFile() image?: UploadedFileModel,
    @Headers('authorization') authorization?: string,
  ) {
    return this.menuService.updateItem(id, user, payload, image, authorization);
  }

  @Delete('items/:id')
  @Roles('SELLER')
  removeItem(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.menuService.removeItem(id, user);
  }
}
