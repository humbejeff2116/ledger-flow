import { and, asc, eq, inArray, lte, or } from 'drizzle-orm';
import { type OutboxEvent, outboxEvents } from '../schemas';
import { executeQuery } from '@shared/db/client';

const DEFAULT_LEASE_MS = 30_000; // Tune to ~3x expected handler runtime
export type ClaimBatchOptions = {
  batchSize?: number;
  leaseMs?: number;
  eventTypes?: string[];
};

export const outboxRepository = {
    async claimBatch(options: ClaimBatchOptions = {}): Promise<OutboxEvent[]> {
    const batchSize = options.batchSize ?? 10;
    const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    const eventTypes = options.eventTypes;

    const now = new Date();
    const processingUntil = new Date(now.getTime() + leaseMs);
    const claimToken = crypto.randomUUID();

    const readinessCondition = or(
      and(eq(outboxEvents.status, 'pending'), lte(outboxEvents.nextAttemptAt, now)),
      and(eq(outboxEvents.status, 'processing'), lte(outboxEvents.processingUntil, now))
    );

    const whereCondition =
      eventTypes && eventTypes.length > 0
        ? and(readinessCondition, inArray(outboxEvents.eventType, eventTypes))
        : readinessCondition;

    return await executeQuery(async (client) => {
      return await client.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(outboxEvents)
          .where(whereCondition)
          .orderBy(asc(outboxEvents.createdAt))
          .limit(batchSize)
          .for('update', { skipLocked: true });

        if (rows.length === 0) return [];

        const claimed: OutboxEvent[] = [];
        for (const row of rows) {
          const isReclaim = row.status === 'processing';
          const nextAttempts = row.attempts + 1;

          const [updated] = await tx
            .update(outboxEvents)
            .set({
              status: 'processing',
              attempts: nextAttempts,
              processingUntil,
              claimToken,
              lastError: isReclaim ? 'Reclaimed expired processing lease after crash/stall' : null,
            })
            .where(eq(outboxEvents.id, row.id))
            .returning();

          if (updated) claimed.push(updated);
        }

        return claimed;
      });
    }, false);
  },

  async markPublished(eventId: string, claimToken?: string): Promise<boolean> {
    const now = new Date();
    const condition = claimToken
      ? and(eq(outboxEvents.id, eventId), eq(outboxEvents.claimToken, claimToken))
      : eq(outboxEvents.id, eventId);

    const updated = await executeQuery(
      (client) =>
        client
          .update(outboxEvents)
          .set({
            status: 'published',
            publishedAt: now,
            processingUntil: null,
            claimToken: null,
            lastError: null,
          })
          .where(condition)
          .returning({ id: outboxEvents.id }),
      false
    );

    return updated.length > 0;
  },

  async scheduleRetryOrDeadLetter(params: {
    event: OutboxEvent;
    errorMessage: string;
    baseDelayMs?: number;
  }): Promise<'retrying' | 'dead_letter' | 'stale_lease'> {
    const { event, errorMessage, baseDelayMs = 1000 } = params;
    const tokenGuard = event.claimToken
      ? and(eq(outboxEvents.id, event.id), eq(outboxEvents.claimToken, event.claimToken))
      : eq(outboxEvents.id, event.id);

    if (event.attempts >= event.maxAttempts) {
      const updated = await executeQuery(
        (client) =>
          client
            .update(outboxEvents)
            .set({
              status: 'dead_letter',
              processingUntil: null,
              claimToken: null,
              lastError: errorMessage,
              deadLetteredAt: new Date(),
            })
            .where(tokenGuard)
            .returning({ id: outboxEvents.id }),
        false
      );
      return updated.length > 0 ? 'dead_letter' : 'stale_lease';
    }

    const expDelay = baseDelayMs * Math.pow(2, Math.max(0, event.attempts - 1));
    const jitterMs = Math.floor(Math.random() * 250);
    const nextAttemptAt = new Date(Date.now() + expDelay + jitterMs);

    const updated = await executeQuery(
      (client) =>
        client
          .update(outboxEvents)
          .set({
            status: 'pending',
            nextAttemptAt,
            processingUntil: null,
            claimToken: null,
            lastError: errorMessage,
          })
          .where(tokenGuard)
          .returning({ id: outboxEvents.id }),
      false
    );

    return updated.length > 0 ? 'retrying' : 'stale_lease';
  },
};