import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqp from 'amqp-connection-manager';
import { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { EXCHANGE_NAME, EventEnvelope } from './events/event-types';

@Injectable()
export class RabbitmqService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitmqService.name);
  private connection: amqp.AmqpConnectionManager;
  private channelWrapper: amqp.ChannelWrapper;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit() {
    await this.connect();
  }

  async onModuleDestroy() {
    try {
      await this.channelWrapper?.close();
      await this.connection?.close();
      this.logger.log('RabbitMQ connection closed');
    } catch (error) {
      this.logger.error(`Error closing RabbitMQ connection: ${error.message}`);
    }
  }

  private async connect() {
    const rabbitmqUrl = this.configService.get<string>('RABBITMQ_URL');

    if (!rabbitmqUrl) {
      this.logger.warn('RABBITMQ_URL not configured, skipping RabbitMQ connection');
      return;
    }

    try {
      this.connection = amqp.connect([rabbitmqUrl], {
        heartbeatIntervalInSeconds: 30,
        reconnectTimeInSeconds: 5,
      });

      this.connection.on('connect', () => {
        this.logger.log('RabbitMQ connected');
      });

      this.connection.on('disconnect', (err) => {
        this.logger.warn(`RabbitMQ disconnected: ${err?.err?.message}`);
      });

      this.connection.on('connectFailed', (err) => {
        this.logger.error(`RabbitMQ connection failed: ${err?.err?.message}`);
      });

      this.channelWrapper = this.connection.createChannel({
        json: true,
        setup: async (channel: ConfirmChannel) => {
          await channel.assertExchange(EXCHANGE_NAME, 'topic', {
            durable: true,
          });

          // Dead letter exchange
          await channel.assertExchange(`${EXCHANGE_NAME}.dlx`, 'topic', {
            durable: true,
          });

          // Dead letter queue
          await channel.assertQueue(`${EXCHANGE_NAME}.dlq`, {
            durable: true,
          });

          await channel.bindQueue(
            `${EXCHANGE_NAME}.dlq`,
            `${EXCHANGE_NAME}.dlx`,
            '#',
          );

          this.logger.log('RabbitMQ channel setup completed');
        },
      });

      await this.channelWrapper.waitForConnect();
    } catch (error) {
      this.logger.error(`Failed to connect to RabbitMQ: ${error.message}`);
    }
  }

  async publish(routingKey: string, event: EventEnvelope): Promise<void> {
    if (!this.channelWrapper) {
      this.logger.warn('RabbitMQ channel not available, skipping publish');
      return;
    }

    try {
      await this.channelWrapper.publish(EXCHANGE_NAME, routingKey, event, {
        persistent: true,
        contentType: 'application/json',
      });
      this.logger.log(
        `Published event ${event.eventType} with routing key ${routingKey}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to publish event ${event.eventType}: ${error.message}`,
      );
      throw error;
    }
  }

  async subscribe(
    queueName: string,
    routingKeys: string[],
    handler: (msg: ConsumeMessage, event: EventEnvelope) => Promise<void>,
  ): Promise<void> {
    if (!this.channelWrapper) {
      this.logger.warn('RabbitMQ channel not available, skipping subscribe');
      return;
    }

    await this.channelWrapper.addSetup(async (channel: ConfirmChannel) => {
      await channel.assertQueue(queueName, {
        durable: true,
        arguments: {
          'x-dead-letter-exchange': `${EXCHANGE_NAME}.dlx`,
          'x-dead-letter-routing-key': queueName,
        },
      });

      for (const routingKey of routingKeys) {
        await channel.bindQueue(queueName, EXCHANGE_NAME, routingKey);
      }

      await channel.consume(queueName, async (msg) => {
        if (!msg) return;

        try {
          const event: EventEnvelope = JSON.parse(msg.content.toString());
          await handler(msg, event);
          channel.ack(msg);
        } catch (error) {
          this.logger.error(
            `Error processing message from ${queueName}: ${error.message}`,
          );
          // Reject and send to DLQ (requeue: false)
          channel.nack(msg, false, false);
        }
      });

      this.logger.log(
        `Subscribed to queue ${queueName} with routing keys: ${routingKeys.join(', ')}`,
      );
    });
  }
}
