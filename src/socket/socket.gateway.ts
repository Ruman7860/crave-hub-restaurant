import { Logger } from '@nestjs/common';
import {
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
  },
  namespace: '/orders',
})
export class OrdersGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(OrdersGateway.name);

  @WebSocketServer()
  server: Server;

  afterInit() {
    this.logger.log('Orders WebSocket Gateway initialized');
  }

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('join-restaurant')
  handleJoinRestaurant(client: Socket, restaurantId: string) {
    client.join(`restaurant:${restaurantId}`);
    this.logger.log(
      `Client ${client.id} joined restaurant room: ${restaurantId}`,
    );
  }

  @SubscribeMessage('join-user')
  handleJoinUser(client: Socket, userId: string) {
    client.join(`user:${userId}`);
    this.logger.log(`Client ${client.id} joined user room: ${userId}`);
  }

  emitNewOrder(restaurantId: string, order: any) {
    this.server.to(`restaurant:${restaurantId}`).emit('NEW_ORDER', order);
  }

  emitOrderStatusUpdate(
    userId: string,
    restaurantId: string,
    order: any,
  ) {
    this.server.to(`user:${userId}`).emit('ORDER_STATUS_UPDATED', order);
    this.server
      .to(`restaurant:${restaurantId}`)
      .emit('ORDER_STATUS_UPDATED', order);
  }

  emitOrderCancelled(restaurantId: string, orderId: string) {
    this.server
      .to(`restaurant:${restaurantId}`)
      .emit('ORDER_CANCELLED', { orderId });
  }
}
