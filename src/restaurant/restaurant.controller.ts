import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { RestaurantQueryDto } from './dto/restaurant-query.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { AuthUser } from './interfaces/auth-user.interface';
import { UploadedFile as UploadedFileModel } from './interfaces/uploaded-file.interface';
import { RestaurantService } from './restaurant.service';

@Controller('api/restaurant')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RestaurantController {
  constructor(private readonly restaurantService: RestaurantService) { }

  @Post()
  @Roles('SELLER')
  @UseInterceptors(FilesInterceptor('images', 10))
  create(
    @CurrentUser() user: AuthUser,
    @Body() payload: CreateRestaurantDto,
    @UploadedFiles() images: UploadedFileModel[] = [],
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.create(user, payload, images ?? [], authorization);
  }

  @Get()
  @Roles('SELLER','CUSTOMER')
  findAll(
    @Query() query: RestaurantQueryDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.findAll(query, authorization);
  }

  @Get('me')
  @Roles('SELLER')
  findMine(
    @CurrentUser() user: AuthUser,
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.findMine(user, authorization);
  }

  @Get(':id')
  @Roles('SELLER','CUSTOMER')
  findOne(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.findOne(id, authorization);
  }

  @Patch(':id')
  @Roles('SELLER')
  @UseInterceptors(FilesInterceptor('images', 10))
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() payload: UpdateRestaurantDto,
    @UploadedFiles() images: UploadedFileModel[] = [],
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.update(
      id,
      user,
      payload,
      images ?? [],
      authorization,
    );
  }

  @Delete(':id')
  @Roles('SELLER')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.restaurantService.remove(id, user);
  }
}