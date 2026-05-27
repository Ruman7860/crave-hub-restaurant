import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'prisma/prisma.service';

@Injectable()
export class ProcessedEventsService {
  private readonly logger = new Logger(ProcessedEventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async isProcessed(eventId: string): Promise<boolean> {
    const [result] = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*)::bigint AS "count"
      FROM "ProcessedEvent"
      WHERE "eventId" = ${eventId}
      LIMIT 1;
    `;

    return Number(result.count) > 0;
  }

  async markProcessed(
    eventId: string,
    eventType: string,
  ): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        INSERT INTO "ProcessedEvent" ("id", "eventId", "eventType", "processedAt")
        VALUES (gen_random_uuid(), ${eventId}, ${eventType}, NOW())
        ON CONFLICT ("eventId") DO NOTHING;
      `;
    } catch (error) {
      this.logger.warn(
        `Failed to mark event ${eventId} as processed: ${error.message}`,
      );
    }
  }
}
