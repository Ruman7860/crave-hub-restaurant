import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';
import { ProcessedEventsService } from '../../processed-events/processed-events.service';
import { OrdersGateway } from '../../socket/socket.gateway';
import { RabbitmqService } from '../rabbitmq.service';
import {
  EventEnvelope,
  EventTypes,
  PaymentFailedPayload,
  PaymentSuccessPayload,
  RoutingKeys,
} from '../events/event-types';

type OrderRow = {
  id: string;
  userId: string;
  restaurantId: string;
  status: string;
};

@Injectable()
export class PaymentEventConsumer implements OnModuleInit {
  private readonly logger = new Logger(PaymentEventConsumer.name);

  constructor(
    private readonly rabbitmqService: RabbitmqService,
    private readonly prisma: PrismaService,
    private readonly processedEventsService: ProcessedEventsService,
    private readonly ordersGateway: OrdersGateway,
  ) {}

  async onModuleInit() {
    await this.rabbitmqService.subscribe(
      'restaurant-service.payment-events',
      [RoutingKeys.PAYMENT_SUCCESS, RoutingKeys.PAYMENT_FAILED],
      async (_msg, event) => {
        switch (event.eventType) {
          case EventTypes.PAYMENT_SUCCESS:
            await this.handlePaymentSuccess(
              event as EventEnvelope<PaymentSuccessPayload>,
            );
            break;
          case EventTypes.PAYMENT_FAILED:
            await this.handlePaymentFailed(
              event as EventEnvelope<PaymentFailedPayload>,
            );
            break;
          default:
            this.logger.warn(`Unknown event type: ${event.eventType}`);
        }
      },
    );
  }

  private async handlePaymentSuccess(
    event: EventEnvelope<PaymentSuccessPayload>,
  ) {
    const { eventId, payload } = event;
    this.logger.log(
      `Processing PAYMENT_SUCCESS for order: ${payload.orderId}`,
    );

    // 1. Idempotency check
    const isProcessed = await this.processedEventsService.isProcessed(eventId);
    if (isProcessed) {
      this.logger.log(`Event ${eventId} already processed, skipping`);
      return;
    }

    // 2. Find order
    const [order] = await this.prisma.$queryRaw<OrderRow[]>`
      SELECT "id", "userId", "restaurantId", "status"
      FROM "Order"
      WHERE "id" = ${payload.orderId}
      LIMIT 1;
    `;

    if (!order) {
      this.logger.error(`Order not found: ${payload.orderId}`);
      return;
    }

    if (order.status !== 'PENDING_PAYMENT') {
      this.logger.warn(
        `Order ${payload.orderId} is not in PENDING_PAYMENT status (current: ${order.status}), skipping`,
      );
      return;
    }

    // 3. Transaction: Update order + mark processed
    const processedEventId = `pe_${eventId}`;
    await this.prisma.$executeRawUnsafe(`
      BEGIN;

      UPDATE "Order"
      SET "paymentStatus" = 'PAID',
          "status" = 'PLACED',
          "paymentReferenceId" = '${payload.paymentId}',
          "placedAt" = NOW(),
          "updatedAt" = NOW()
      WHERE "id" = '${payload.orderId}';

      INSERT INTO "ProcessedEvent" ("id", "eventId", "eventType", "processedAt")
      VALUES ('${processedEventId}', '${eventId}', '${EventTypes.PAYMENT_SUCCESS}', NOW())
      ON CONFLICT ("eventId") DO NOTHING;

      COMMIT;
    `);

    // 4. Clear cart
    try {
      await this.prisma.$executeRaw`
        DELETE FROM "Cart"
        WHERE "userId" = ${order.userId}
          AND "restaurantId" = ${order.restaurantId};
      `;
      this.logger.log(
        `Cart cleared for user ${order.userId}, restaurant ${order.restaurantId}`,
      );
    } catch (error) {
      this.logger.warn(`Failed to clear cart: ${error.message}`);
    }

    // 5. Emit Socket.IO new order event
    const orderData = await this.getFullOrder(payload.orderId);
    this.ordersGateway.emitNewOrder(order.restaurantId, orderData);

    this.logger.log(
      `Payment success processed for order: ${payload.orderId}`,
    );
  }

  private async handlePaymentFailed(
    event: EventEnvelope<PaymentFailedPayload>,
  ) {
    const { eventId, payload } = event;
    this.logger.log(
      `Processing PAYMENT_FAILED for order: ${payload.orderId}`,
    );

    // 1. Idempotency check
    const isProcessed = await this.processedEventsService.isProcessed(eventId);
    if (isProcessed) {
      this.logger.log(`Event ${eventId} already processed, skipping`);
      return;
    }

    // 2. Update Order
    await this.prisma.$executeRaw`
      UPDATE "Order"
      SET "paymentStatus" = 'FAILED',
          "status" = 'PAYMENT_FAILED',
          "updatedAt" = NOW()
      WHERE "id" = ${payload.orderId}
        AND "status" = 'PENDING_PAYMENT';
    `;

    // 3. Mark processed
    await this.processedEventsService.markProcessed(
      eventId,
      EventTypes.PAYMENT_FAILED,
    );

    this.logger.log(
      `Payment failed processed for order: ${payload.orderId}`,
    );
  }

  private async getFullOrder(orderId: string) {
    const [order] = await this.prisma.$queryRaw<any[]>`
      SELECT * FROM "Order" WHERE "id" = ${orderId} LIMIT 1;
    `;

    const items = await this.prisma.$queryRaw<any[]>`
      SELECT * FROM "OrderItem" WHERE "orderId" = ${orderId};
    `;

    return { ...order, items };
  }
}
