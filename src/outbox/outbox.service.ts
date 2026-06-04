import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { PrismaService } from 'prisma/prisma.service';
import { RabbitmqService } from '../rabbitmq/rabbitmq.service';
import {
  EventEnvelope,
  EventTypes,
  RoutingKeys,
} from '../rabbitmq/events/event-types';

type OutboxEventRow = {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: string;
  status: string;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
};

const EVENT_TYPE_TO_ROUTING_KEY: Record<string, string> = {
  [EventTypes.ORDER_CREATED]: RoutingKeys.ORDER_CREATED,
  [EventTypes.ORDER_CANCELLED]: RoutingKeys.ORDER_CANCELLED,
  ORDER_STATUS_UPDATED: 'order.status.updated',
  PAYMENT_EXPIRED: 'order.payment.expired',
};

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmqService: RabbitmqService,
  ) {}

  @Interval(5000)
  async processOutbox() {
    this.logger.log('Processing outbox events initiated.')
    if (this.processing) return;
    this.processing = true;

    try {
      const events = await this.prisma.$queryRaw<OutboxEventRow[]>`
        SELECT *
        FROM "OutboxEvent"
        WHERE "status" = 'PENDING'
          AND "retryCount" < 5
        ORDER BY "createdAt" ASC
        LIMIT 20;
      `;

      if (events.length === 0) {
        this.logger.log('No outbox events found.');
        return;
      }

      this.logger.log(`Processing ${events.length} outbox event(s)`);

      for (const event of events) {
        try {
          const routingKey =
            EVENT_TYPE_TO_ROUTING_KEY[event.eventType] ||
            `order.${event.eventType.toLowerCase()}`;

          let payload: any;
          try {
            payload =
              typeof event.payload === 'string'
                ? JSON.parse(event.payload)
                : event.payload;
          } catch {
            payload = event.payload;
          }

          const envelope: EventEnvelope = {
            eventId: event.id,
            eventType: event.eventType,
            version: 1,
            timestamp: event.createdAt.toISOString(),
            payload,
          };

          await this.rabbitmqService.publish(routingKey, envelope);

          await this.prisma.$executeRaw`
            UPDATE "OutboxEvent"
            SET "status" = 'PROCESSED', "processedAt" = NOW(), "updatedAt" = NOW()
            WHERE "id" = ${event.id};
          `;

          this.logger.log(
            `Outbox event ${event.id} (${event.eventType}) published successfully`,
          );
        } catch (error) {
          this.logger.error(
            `Failed to process outbox event ${event.id}: ${error.message}`,
          );

          await this.prisma.$executeRaw`
            UPDATE "OutboxEvent"
            SET "retryCount" = "retryCount" + 1, "updatedAt" = NOW()
            WHERE "id" = ${event.id};
          `;
        }
      }
    } catch (error) {
      this.logger.error(`Outbox processing error: ${error.message}`);
    } finally {
      this.processing = false;
    }
  }
}
