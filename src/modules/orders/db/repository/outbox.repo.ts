import { and, asc, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { orders, type OutboxEvent, outboxEvents } from '../schemas';
import { executeQuery } from '@shared/db/client';
import { recordAuditLog } from '@modules/audit/db/repository/audit.repo';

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


export const outboxAdminRepository = {
  async listDeadLetter(params: { eventType?: string; limit?: number } = {}): Promise<OutboxEvent[]> {
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    const whereClause = params.eventType
      ? and(eq(outboxEvents.status, 'dead_letter'), eq(outboxEvents.eventType, params.eventType))
      : eq(outboxEvents.status, 'dead_letter');

    return await executeQuery(
      (client) =>
        client
          .select()
          .from(outboxEvents)
          .where(whereClause)
          .orderBy(desc(outboxEvents.deadLetteredAt), desc(outboxEvents.createdAt))
          .limit(limit),
      false
    );
  },

  async replayDeadLetterEvent(params: {
    eventId: string;
    resetAttempts?: boolean;
    reason?: string;
  }): Promise<{ replayed: boolean; event?: OutboxEvent }> {
    const now = new Date();

    return await executeQuery(async (client) => {
      return await client.transaction(async (tx) => {
        const [event] = await tx
          .update(outboxEvents)
          .set({
            status: 'pending',
            attempts: params.resetAttempts ? 0 : sql`${outboxEvents.attempts}`,
            nextAttemptAt: now,
            processingUntil: null,
            claimToken: null,
            deadLetteredAt: null,
            lastError: params.reason ? `Replayed by admin: ${params.reason}` : null,
          })
          .where(and(eq(outboxEvents.id, params.eventId), eq(outboxEvents.status, 'dead_letter')))
          .returning();

        if (!event) {
          return { replayed: false };
        }

        // If an order.created event had marked the order payment_failed, move it back to pending_payment
        if (event.eventType === 'order.created') {
          await tx
            .update(orders)
            .set({ status: 'pending_payment', updatedAt: now })
            .where(and(eq(orders.id, event.aggregateId), eq(orders.status, 'payment_failed')));
        }

        recordAuditLog(tx, { 
          entityType: 'order', 
          entityId: params.eventId, 
          action: 'dlq.replayed', 
          actor: 'admin',
          metadata: { 
            reason: params.reason, 
            resetAttempts: params.resetAttempts 
          }
        })

        return { replayed: true, event };
      });
    }, false);
  },

  async replayDeadLetterBatch(params: {
    eventIds?: string[];
    limit?: number;
    resetAttempts?: boolean;
    reason?: string;
  }): Promise<{ replayedCount: number; eventIds: string[] }> {
    const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);
    const now = new Date();

    return await executeQuery(async (client) => {
      return await client.transaction(async (tx) => {
        const candidates = await tx
          .select({ id: outboxEvents.id, eventType: outboxEvents.eventType, aggregateId: outboxEvents.aggregateId })
          .from(outboxEvents)
          .where(
            params.eventIds?.length
              ? and(eq(outboxEvents.status, 'dead_letter'), inArray(outboxEvents.id, params.eventIds))
              : eq(outboxEvents.status, 'dead_letter')
          )
          .limit(limit)
          .for('update', { skipLocked: true });

        if (candidates.length === 0) {
          return { replayedCount: 0, eventIds: [] };
        }

        const ids = candidates.map((c) => c.id);

        await tx
          .update(outboxEvents)
          .set({
            status: 'pending',
            attempts: params.resetAttempts ? 0 : sql`${outboxEvents.attempts}`,
            nextAttemptAt: now,
            processingUntil: null,
            claimToken: null,
            deadLetteredAt: null,
            lastError: params.reason ? `Batch replayed by admin: ${params.reason}` : null,
          })
          .where(inArray(outboxEvents.id, ids));

        const orderIdsToReset = candidates
          .filter((c) => c.eventType === 'order.created')
          .map((c) => c.aggregateId);

        if (orderIdsToReset.length > 0) {
          await tx
            .update(orders)
            .set({ status: 'pending_payment', updatedAt: now })
            .where(and(inArray(orders.id, orderIdsToReset), eq(orders.status, 'payment_failed')));
        }

        // TODO: record audit log

        return { replayedCount: ids.length, eventIds: ids };
      });
    }, false);
  },
};