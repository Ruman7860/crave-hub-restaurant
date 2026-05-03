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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
@Roles('SELLER')
export class RestaurantController {
  constructor(private readonly restaurantService: RestaurantService) {}

  @Post()
  @UseInterceptors(FileInterceptor('image'))
  create(
    @CurrentUser() user: AuthUser,
    @Body() payload: CreateRestaurantDto,
    @UploadedFile() image?: UploadedFileModel,
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.create(user, payload, image, authorization);
  }

  @Get()
  findAll(@Query() query: RestaurantQueryDto) {
    return this.restaurantService.findAll(query);
  }

  @Get('me')
  findMine(@CurrentUser() user: AuthUser) {
    return this.restaurantService.findMine(user);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.restaurantService.findOne(id);
  }

  @Patch(':id')
  @UseInterceptors(FileInterceptor('image'))
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() payload: UpdateRestaurantDto,
    @UploadedFile() image?: UploadedFileModel,
    @Headers('authorization') authorization?: string,
  ) {
    return this.restaurantService.update(
      id,
      user,
      payload,
      image,
      authorization,
    );
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.restaurantService.remove(id, user);
  }
}
