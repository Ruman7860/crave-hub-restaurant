import { Module, forwardRef } from '@nestjs/common';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { OrderExpiryService } from './order-expiry.service';
import { SocketModule } from '../socket/socket.module';
import { RabbitmqModule } from '../rabbitmq/rabbitmq.module';
import { ProcessedEventsModule } from '../processed-events/processed-events.module';

@Module({
  imports: [
    forwardRef(() => SocketModule),
    forwardRef(() => RabbitmqModule),
    ProcessedEventsModule,
  ],
  controllers: [OrderController],
  providers: [OrderService, OrderExpiryService],
  exports: [OrderService],
})
export class OrderModule {}
