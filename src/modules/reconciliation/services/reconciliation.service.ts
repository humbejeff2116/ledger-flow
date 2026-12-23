import { sql } from 'drizzle-orm';
import { executeQuery } from '@shared/db/client';

export type ReconciliationReport = {
  checkedAt: string;
  healthy: boolean;
  checks: {
    unbalancedLedgerGroups: number;
    settledOrdersMissingSettlement: number;
    paidOrdersMissingOutboxEvent: number;
    deadLetterByEventType: Record<string, number>;
  };
};

export async function runReconciliation(): Promise<ReconciliationReport> {
  return await executeQuery(async (client) => {
    // 1. Double-entry invariant: SUM(debit) must equal SUM(credit) per event
    const unbalancedRes = await client.execute(sql`
      SELECT COUNT(*)::int AS count FROM (
        SELECT outbox_event_id
        FROM ledger_entries
        GROUP BY outbox_event_id
        HAVING SUM(CASE WHEN direction = 'debit' THEN amount_cents ELSE 0 END)
            <> SUM(CASE WHEN direction = 'credit' THEN amount_cents ELSE 0 END)
      ) t
    `);

    // 2. Every 'settled' order must have a corresponding row in settlements
    const missingSettlementRes = await client.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM orders o
      LEFT JOIN settlements s ON s.order_id = o.id
      WHERE o.status = 'settled' AND s.id IS NULL
    `);

    // 3. Every 'paid' order older than 2 minutes should have an order.paid outbox event
    const stuckPaidRes = await client.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM orders o
      LEFT JOIN outbox_events e
        ON e.aggregate_id = o.id AND e.event_type = 'order.paid'
      WHERE o.status = 'paid'
        AND o.updated_at < NOW() - INTERVAL '2 minutes'
        AND e.id IS NULL
    `);

    // 4. Current dead-letter backlog grouped by event_type
    const dlqRes = await client.execute(sql`
      SELECT event_type, COUNT(*)::int AS count
      FROM outbox_events
      WHERE status = 'dead_letter'
      GROUP BY event_type
    `);

    const getCount = (res: unknown): number => {
      const rows = Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
      return Number((rows[0] as { count?: number | string } | undefined)?.count ?? 0);
    };

    const dlqRows = (Array.isArray(dlqRes) ? dlqRes : ((dlqRes as { rows?: unknown[] }).rows ?? [])) as Array<{
      event_type: string;
      count: number | string;
    }>;

    const deadLetterByEventType: Record<string, number> = {};
    for (const row of dlqRows) {
      deadLetterByEventType[row.event_type] = Number(row.count);
    }

    const unbalancedLedgerGroups = getCount(unbalancedRes);
    const settledOrdersMissingSettlement = getCount(missingSettlementRes);
    const paidOrdersMissingOutboxEvent = getCount(stuckPaidRes);
    const hasDlq = Object.keys(deadLetterByEventType).length > 0;

    return {
      checkedAt: new Date().toISOString(),
      healthy:
        unbalancedLedgerGroups === 0 &&
        settledOrdersMissingSettlement === 0 &&
        paidOrdersMissingOutboxEvent === 0 &&
        !hasDlq,
      checks: {
        unbalancedLedgerGroups,
        settledOrdersMissingSettlement,
        paidOrdersMissingOutboxEvent,
        deadLetterByEventType,
      },
    };
  }, false);
}
