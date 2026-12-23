import crypto from 'node:crypto';
import { auditLogs } from '../schemas/audit.schema';
import { DbClientOrTx } from '@shared/db/client';

type AuditEntryInput = {
  entityType: 'order' | 'outbox_event' | 'settlement';
  entityId: string;
  action: string;
  actor: string;
  metadata?: Record<string, unknown>;
};

export async function recordAuditLog(
  txOrClient: DbClientOrTx,
  input: AuditEntryInput
): Promise<void> {
  await txOrClient.insert(auditLogs).values({
    id: crypto.randomUUID(),
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    actor: input.actor,
    metadata: input.metadata ?? {},
  });
}
