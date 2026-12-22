import crypto from 'node:crypto';
import { eq, desc } from 'drizzle-orm';
import { ActualDbSource, executeQuery, executeQueryWithSource } from '@shared/db/client';
import { Order, orders, OrderStatus, outboxEvents } from '../schemas';
import { getReplicaLagSnapshot, probeReplicaDirect } from '@shared/db/replication-lag';

export type ReadSource = 'primary' | 'replica';

export const orderRepository = {
  async createOrderWithOutbox(params: {
    userId: string;
    amountCents: number;
    currency?: string;
    idempotencyKey: string;
  }) {
    const currency = params.currency ?? 'NGN';
    // const orderId = crypto.randomUUID();
    // const eventId = crypto.randomUUID();

    return await executeQuery(async (client) => {
      return await client.transaction(async (tx) => {
        const [createdOrder] = await tx
          .insert(orders)
          .values({
            // id: orderId,
            userId: params.userId,
            amountCents: params.amountCents,
            currency,
            status: 'pending_payment',
            idempotencyKey: params.idempotencyKey,
          })
          .returning();

        const [createdEvent] = await tx
          .insert(outboxEvents)
          .values({
            // id: eventId,
            aggregateType: 'order',
            aggregateId: createdOrder.id,
            eventType: 'order.created',
            status: 'pending',
            nextAttemptAt: new Date(),
            payload: {
              orderId: createdOrder.id,
              userId: createdOrder.userId,
              amountCents: createdOrder.amountCents,
              currency: createdOrder.currency,
              status: createdOrder.status,
              occurredAt: createdOrder.createdAt.toISOString(),
            },
          })
          .returning();

        return { order: createdOrder, outboxEvent: createdEvent };
      });
    }, false);
  },

  async findByIdempotencyKey(idempotencyKey: string) {
    const rows = await executeQuery(
      (client) =>
        client
          .select()
          .from(orders)
          .where(eq(orders.idempotencyKey, idempotencyKey))
          .limit(1),
      true
    );
    return rows[0] ?? null;
  },

  async getOrderById(id: string, requirePrimary = false) {
    const rows = await executeQuery(
      (client) => client.select().from(orders).where(eq(orders.id, id)).limit(1),
      !requirePrimary
    );
    return rows[0] ?? null;
  },

  async getOrdersByUser(userId: string, limit = 20, offset = 0) {
    return await executeQuery(
      (client) =>
        client
          .select()
          .from(orders)
          .where(eq(orders.userId, userId))
          .orderBy(desc(orders.createdAt))
          .limit(limit)
          .offset(offset),
      true
    );
  },

  async updateStatus(orderId: string, status: OrderStatus) {
    const rows = await executeQuery(
      (client) =>
        client
          .update(orders)
          .set({ status, updatedAt: new Date() })
          .where(eq(orders.id, orderId))
          .returning(),
      false
    );
    return rows[0] ?? null;
  },

  async getOrderByIdWithMeta(
  id: string,
  options: { requirePrimary?: boolean; maxLagMs?: number } = {}
): Promise<{ order: Order | null; source: ActualDbSource; lagMs: number | null }> {
  const maxLagMs = options.maxLagMs ?? Number(process.env.MAX_REPLICA_LAG_MS ?? '5000');

  let usePrimary = Boolean(options.requirePrimary);
  let lagMs: number | null = null;

  if (!usePrimary) {
    try {
      const probe = await probeReplicaDirect();
      lagMs = probe.snapshot?.replayLagMs ?? null;
      if (!probe.inRecovery || probe.snapshot?.isLagging) {
        usePrimary = true;
      }
      if (lagMs !== null && lagMs > maxLagMs && probe.snapshot?.isLagging) {
        usePrimary = true;
      }
    } catch {
      usePrimary = true;
    }
  }

  const { data: rows, source } = await executeQueryWithSource(
    (client) => client.select().from(orders).where(eq(orders.id, id)).limit(1),
    !usePrimary
  );

  return {
    order: rows[0] ?? null,
    source,
    lagMs,
  };
}

};