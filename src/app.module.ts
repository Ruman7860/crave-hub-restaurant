import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { RestaurantModule } from './restaurant/restaurant.module';
import { MenuModule } from './menu/menu.module';
import { CartModule } from './cart/cart.module';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaModule } from 'prisma/prisma.module';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { AddressModule } from './address/address.module';
import { OrderModule } from './order/order.module';
import { RabbitmqModule } from './rabbitmq/rabbitmq.module';
import { SocketModule } from './socket/socket.module';
import { OutboxModule } from './outbox/outbox.module';
import { ProcessedEventsModule } from './processed-events/processed-events.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: "15d" }
      }),
      inject: [ConfigService],
      global: true,
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    RestaurantModule,
    MenuModule,
    CartModule,
    AddressModule,
    OrderModule,
    RabbitmqModule,
    SocketModule,
    OutboxModule,
    ProcessedEventsModule,
  ],
  controllers: [AppController],
  providers: [AppService, JwtStrategy],
})
export class AppModule { }
