import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';

type ExpiredOrderRow = {
  id: string;
  userId: string;
  restaurantId: string;
};

@Injectable()
export class OrderExpiryService {
  private readonly logger = new Logger(OrderExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('*/5 * * * *')
  async handleExpiredOrders() {
    this.logger.log('Checking for expired pending payment orders...');

    const expiredOrders = await this.prisma.$queryRaw<ExpiredOrderRow[]>`
      SELECT "id", "userId", "restaurantId"
      FROM "Order"
      WHERE "status" = 'PENDING_PAYMENT'
        AND "createdAt" < NOW() - INTERVAL '15 minutes';
    `;

    if (expiredOrders.length === 0) {
      this.logger.log('No expired orders found');
      return;
    }

    this.logger.log(`Found ${expiredOrders.length} expired order(s)`);

    for (const order of expiredOrders) {
      try {
        const outboxId = randomUUID();
        const outboxPayload = JSON.stringify({
          orderId: order.id,
          userId: order.userId,
          restaurantId: order.restaurantId,
          reason: 'Payment timeout - 15 minutes expired',
        });

        await this.prisma.$executeRawUnsafe(`
          BEGIN;

          UPDATE "Order"
          SET "paymentStatus" = 'EXPIRED', "status" = 'PAYMENT_FAILED', "updatedAt" = NOW()
          WHERE "id" = '${order.id}' AND "status" = 'PENDING_PAYMENT';

          INSERT INTO "OutboxEvent" ("id", "eventType", "aggregateId", "payload", "status", "retryCount", "createdAt", "updatedAt")
          VALUES ('${outboxId}', 'PAYMENT_EXPIRED', '${order.id}', '${outboxPayload.replace(/'/g, "''")}', 'PENDING', 0, NOW(), NOW());

          COMMIT;
        `);

        this.logger.log(`Order ${order.id} expired and marked as PAYMENT_FAILED`);
      } catch (error) {
        this.logger.error(
          `Failed to expire order ${order.id}: ${error.message}`,
        );
      }
    }
  }
}
