import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { executeQuery } from '@shared/db/client';
import {
  ledgerEntries,
  orders,
  outboxEvents,
  settlements,
  type OutboxEvent,
} from '@modules/orders/db/schemas';
import { outboxRepository } from '@modules/orders/db/repository/outbox.repo';
import { recordAuditLog } from '@modules/audit/db/repository/audit.repo';

type OrderPaidPayload = {
  orderId: string;
  userId: string;
  amountCents: number;
  currency: string;
  providerRef?: string;
};

function computeSettlementSplit(grossAmountCents: number) {
  // Example: 1.5% platform/processing fee, rounded to nearest cent
  const feeCents = Math.round(grossAmountCents * 0.015);
  const netAmountCents = grossAmountCents - feeCents;
  return { feeCents, netAmountCents };
}

async function processSettlementEvent(event: OutboxEvent): Promise<void> {
  if (event.eventType !== 'order.paid') {
    return;
  }

  const payload = event.payload as unknown as OrderPaidPayload;

  try {
    const { feeCents, netAmountCents } = computeSettlementSplit(payload.amountCents);

    // Optional fault injection for testing DLQ/retries on settlement
    if (process.env.SETTLEMENT_FORCE_FAIL === 'true') {
      throw new Error(`Simulated ledger/settlement failure for order ${payload.orderId}`);
    }

    await executeQuery(async (client) => {
      await client.transaction(async (tx) => {
        // Balanced double-entry postings for this settlement event:
        // 1. Debit gateway clearing account for full gross amount
        // 2. Credit merchant payable account for net payout
        // 3. Credit platform fee revenue account for fee
        await tx
          .insert(ledgerEntries)
          .values([
            {
              // id: crypto.randomUUID(),
              orderId: payload.orderId,
              outboxEventId: event.id,
              accountCode: 'clearing:gateway',
              direction: 'debit',
              amountCents: payload.amountCents,
              currency: payload.currency,
            },
            {
              // id: crypto.randomUUID(),
              orderId: payload.orderId,
              outboxEventId: event.id,
              accountCode: 'merchant:payable',
              direction: 'credit',
              amountCents: netAmountCents,
              currency: payload.currency,
            },
            {
              // id: crypto.randomUUID(),
              orderId: payload.orderId,
              outboxEventId: event.id,
              accountCode: 'platform:fee',
              direction: 'credit',
              amountCents: feeCents,
              currency: payload.currency,
            },
          ])
          .onConflictDoNothing({
            target: [
              ledgerEntries.outboxEventId,
              ledgerEntries.accountCode,
              ledgerEntries.direction,
            ],
          });

        await tx
          .insert(settlements)
          .values({
            // id: crypto.randomUUID(),
            orderId: payload.orderId,
            outboxEventId: event.id,
            grossAmountCents: payload.amountCents,
            feeCents,
            netAmountCents,
            currency: payload.currency,
            status: 'settled',
          })
          .onConflictDoNothing({ target: settlements.outboxEventId });

        await tx
          .update(orders)
          .set({
            status: 'settled',
            updatedAt: new Date(),
          })
          .where(and(eq(orders.id, payload.orderId), eq(orders.status, 'paid')));

          recordAuditLog(tx, { 
            entityType: 'order', 
            entityId: payload.orderId, 
            action: 'order.settled', 
            actor: 'settlement_worker',
            metadata: { 
              grossAmountCents: payload.amountCents, 
              feeCents, 
              netAmountCents 
            } 
          });

          await tx
          .insert(outboxEvents)
          .values({
            aggregateType: 'order',
            aggregateId: payload.orderId,
            eventType: 'order.settled',
            payload: {
              orderId: payload.orderId,
              userId: payload.userId,
              amountCents: payload.amountCents,
              currency: payload.currency,
              providerRef: payload.providerRef,
            },
            status: 'pending',
            nextAttemptAt: new Date(),
          })
          .onConflictDoNothing();
      });
    }, false);

    const marked = await outboxRepository.markPublished(event.id, event.claimToken ?? undefined);
    if (!marked) {
      console.warn(`[settlement:stale] Lease expired before markPublished for event=${event.id}`);
      return;
    }

    console.info(
      `[settlement] Settled order=${payload.orderId} gross=${payload.amountCents} net=${netAmountCents} fee=${feeCents}`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown settlement error';
    const outcome = await outboxRepository.scheduleRetryOrDeadLetter({
      event,
      errorMessage: message,
      baseDelayMs: 1000,
    });

    if (outcome === 'stale_lease') {
      console.warn(`[settlement:stale] Lease expired before completion for event=${event.id}`);
    } else if (outcome === 'dead_letter') {
      console.error(`[settlement:dlq] Event=${event.id} order=${payload.orderId} moved to DLQ: ${message}`);
    } else {
      console.warn(
        `[settlement:retry] Attempt ${event.attempts}/${event.maxAttempts} failed for event=${event.id}: ${message}`
      );
    }
  }
}


export async function runSettlementTick(batchSize = 10): Promise<void> {
  const batch = await outboxRepository.claimBatch({
    batchSize,
    eventTypes: ['order.paid'],
  });
  for (const event of batch) {
    await processSettlementEvent(event);
  }
}

export function startSettlementWorker(intervalMs = 1500): () => void {
  console.log(`[settlement] Running with PID: ${process.pid}`);

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const loop = async () => {
    if (stopped) return;
    try {
      await runSettlementTick(10);
    } catch (err) {
      console.error('[settlement] Relay tick error:', err);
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