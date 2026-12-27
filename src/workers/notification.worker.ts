import crypto from 'node:crypto';
import { executeQuery } from '@shared/db/client';
import { notifications } from '../modules/audit/db/schemas/audit.schema';
import { outboxRepository } from '../modules/orders/db/repository/outbox.repo';
import type { OutboxEvent } from '../modules/orders/db/schemas';

export async function processNotificationEvent(event: OutboxEvent): Promise<void> {
  const payload = event.payload as { orderId?: string; userId?: string; amountCents?: number; currency?: string };
  if (!payload.orderId) {
    await outboxRepository.markPublished(event.id, event.claimToken ?? undefined);
    return;
  }

  const template = event.eventType === 'order.settled' ? 'settlement_complete' : 'payment_receipt';

  // Insert with onConflictDoNothing first (or check returned row) so retries are idempotent
  const inserted = await executeQuery(async (client) => {
    return await client
      .insert(notifications)
      .values({
        id: crypto.randomUUID(),
        orderId: payload.orderId!,
        outboxEventId: event.id,
        channel: 'email',
        recipient: payload.userId ?? 'unknown-user',
        template,
        status: 'sent',
      })
      .onConflictDoNothing({
        target: [notifications.outboxEventId, notifications.channel],
      })
      .returning({ id: notifications.id });
  }, false);

  if (inserted.length === 0) {
    console.info(`[notify] Duplicate skipped for event=${event.id} order=${payload.orderId}`);
  } else {
    console.info(`[notify] Sent ${template} email for order=${payload.orderId} event=${event.id}`);
  }

  await outboxRepository.markPublished(event.id, event.claimToken ?? undefined);
}


export async function runNotificationTick(batchSize = 10): Promise<void> {
  const batch = await outboxRepository.claimBatch({
    batchSize,
    eventTypes: ['order.settled'],
  });
  for (const event of batch) {
    await processNotificationEvent(event);
  }
}

export function startNotificationWorker(intervalMs = 2000): () => void {
  console.log(`[notify] Running with PID: ${process.pid}`);

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const loop = async () => {
    if (stopped) return;
    try {
      await runNotificationTick(10);
    } catch (err) {
      console.error('[notify] Relay tick error:', err);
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
