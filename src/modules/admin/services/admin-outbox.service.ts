import { outboxAdminRepository } from '@modules/orders/db/repository/outbox.repo';
import { ServiceError } from '@modules/users';

function extractPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as { code?: string; cause?: { code?: string } };
  return record.code ?? record.cause?.code;
}

class AdminOutboxService {
  async listDeadLetter({
    eventType,
    limit,
  }: {
    eventType?: string;
    limit: number;
  }) {
    let events;
    try {
      events = await outboxAdminRepository.listDeadLetter({ eventType, limit });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      throw new ServiceError(`Failed to fetch outbox DLQ events}: ${message}`, 500);
    }

    return events;
  }


  async replayDeadLetterEvent({
    eventId,
    resetAttempts,
    reason,
  }: {
    eventId: string;
    resetAttempts?: boolean;
    reason?: string;
  }) {
    let res;
    try {
      res = await outboxAdminRepository.replayDeadLetterEvent({
      eventId,
      resetAttempts,
      reason,
    });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      throw new ServiceError(`Failed to replay event ${eventId}: ${message}`, 500);
    }
    
    if (!res.replayed) {
      throw new ServiceError(`Outbox event ${eventId} is not in dead_letter status`, 404)
    }

    return res;
  }
}

export const adminOutboxService = new AdminOutboxService();