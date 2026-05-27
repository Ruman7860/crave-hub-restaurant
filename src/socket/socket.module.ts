import { Module } from '@nestjs/common';
import { OrdersGateway } from './socket.gateway';

@Module({
  providers: [OrdersGateway],
  exports: [OrdersGateway],
})
export class SocketModule {}
