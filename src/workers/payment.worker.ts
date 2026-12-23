import crypto from 'node:crypto';
import { and, eq, inArray, not } from 'drizzle-orm';
import { executeQuery } from '../shared/db/client';
import { orders, outboxEvents, paymentAttempts, type OutboxEvent } from '../modules/orders/db/schemas';
import { outboxRepository } from '../modules/orders/db/repository/outbox.repo';
import { recordAuditLog } from '@modules/audit/db/repository/audit.repo';

type OrderCreatedPayload = {
  orderId: string;
  userId: string;
  amountCents: number;
  currency: string;
  forceFail?: boolean;
};

async function simulateGatewayCharge(payload: OrderCreatedPayload): Promise<{ providerRef: string }> {
  // Simulate network latency
  await new Promise((resolve) => setTimeout(resolve, 4_000));

  const failRate = Number(process.env.PAYMENT_FAIL_RATE ?? '0');
  const shouldFail =
    Boolean(payload.forceFail) ||
    payload.amountCents % 13 === 0 ||
    (failRate > 0 && Math.random() < failRate);

  if (shouldFail) {
    throw new Error(`Gateway timeout/declined for order ${payload.orderId} (${payload.amountCents} ${payload.currency})`);
  }

  return {
    providerRef: `pay_${crypto.randomBytes(6).toString('hex')}`,
  };
}

async function processOutboxEvent(event: OutboxEvent): Promise<void> {
  if (event.eventType !== 'order.created') {
    await outboxRepository.markPublished(event.id, event.claimToken ?? undefined);
    return;
  }

  const payload = event.payload as unknown as OrderCreatedPayload;

  try {
    console.log('simulating gateway charge')
    const { providerRef } = await simulateGatewayCharge(payload);

    await executeQuery(async (client) => {
      await client.transaction(async (tx) => {
        await tx
          .insert(paymentAttempts)
          .values({
            // id: crypto.randomUUID(),
            orderId: payload.orderId,
            outboxEventId: event.id,
            attemptNumber: event.attempts,
            status: 'succeeded',
            providerRef,
          })
          .onConflictDoNothing({ target: paymentAttempts.outboxEventId });

        await tx
          .update(orders)
          .set({
            status: 'paid',
            updatedAt: new Date(),
          })
          .where(eq(orders.id, payload.orderId));

          recordAuditLog(tx, { 
            entityType: 'order', 
            entityId: payload.orderId, 
            action: 'order.paid', 
            actor: 'payment_worker', 
            metadata: { providerRef } 
          })

        await tx
          .insert(outboxEvents)
          .values({
            // id: crypto.randomUUID(),
            aggregateType: 'order',
            aggregateId: payload.orderId,
            eventType: 'order.paid',
            payload: {
              orderId: payload.orderId,
              userId: payload.userId,
              amountCents: payload.amountCents,
              currency: payload.currency,
              providerRef,
            },
            status: 'pending',
            nextAttemptAt: new Date(),
          })
          .onConflictDoNothing();
      });
    }, false);

    await outboxRepository.markPublished(event.id, event.claimToken ?? undefined);
    console.info(`[worker] Published & paid order=${payload.orderId} event=${event.id} ref=${providerRef}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown payment error';

    await executeQuery(async (client) => {
      await client.insert(paymentAttempts).values({
        // id: crypto.randomUUID(),
        orderId: payload.orderId,
        outboxEventId: event.id,
        attemptNumber: event.attempts,
        status: 'failed',
        errorMessage: message,
      }).onConflictDoNothing({ target: paymentAttempts.outboxEventId });
    }, false);

    const outcome = await outboxRepository.scheduleRetryOrDeadLetter({
      event,
      errorMessage: message,
      baseDelayMs: 1000,
    });

    if (outcome === 'dead_letter') {
      await executeQuery(
        (client) =>
          client
            .update(orders)
            .set({ status: 'payment_failed', updatedAt: new Date() })
            .where(and(
              eq(orders.id, payload.orderId),
              not(inArray(orders.status, ['paid', 'settled']))
            )),
        false
      );
      console.error(`[worker:dlq] Moved event=${event.id} order=${payload.orderId} to DLQ after ${event.attempts} attempts: ${message}`);
    } else if (outcome === 'stale_lease') {
      console.warn(`[worker:stale] Lease expired before completion; another worker owns event=${event.id}`)
    } else {
      console.warn(`[worker:retry] Attempt ${event.attempts}/${event.maxAttempts} failed for event=${event.id}; backing off: ${message}`);
    }
  }
}

export async function runRelayTick(batchSize = 10): Promise<void> {
  const batch = await outboxRepository.claimBatch({
    batchSize,
    eventTypes: ['order.created']
  });
  for (const event of batch) {
    await processOutboxEvent(event);
  }
}

export function startPaymentWorker(intervalMs = 1500): () => void {
  console.log(`[worker] Running with PID: ${process.pid}`);

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const loop = async () => {
    if (stopped) return;
    try {
      await runRelayTick(10);
    } catch (err) {-
      console.error('[worker] Relay tick error:', err);
    }
    if (!stopped) {
      timer = setTimeout(loop, intervalMs);
    }
  };

  void loop();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}