import { Module } from '@nestjs/common';
import { OutboxService } from './outbox.service';
import { RabbitmqModule } from '../rabbitmq/rabbitmq.module';

@Module({
  imports: [RabbitmqModule],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
