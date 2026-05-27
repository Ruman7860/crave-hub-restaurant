import { Module, forwardRef } from '@nestjs/common';
import { RabbitmqService } from './rabbitmq.service';
import { PaymentEventConsumer } from './consumers/payment-event.consumer';
import { ProcessedEventsModule } from '../processed-events/processed-events.module';
import { SocketModule } from '../socket/socket.module';

@Module({
  imports: [
    ProcessedEventsModule,
    forwardRef(() => SocketModule),
  ],
  providers: [RabbitmqService, PaymentEventConsumer],
  exports: [RabbitmqService],
})
export class RabbitmqModule {}
