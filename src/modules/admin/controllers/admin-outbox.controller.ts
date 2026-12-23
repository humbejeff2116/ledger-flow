import { Request, Response, NextFunction } from 'express';
import { ProblemError } from '@shared/middleware/error.handler';
import { ServiceError } from '@modules/users';
import { adminOutboxService } from '../services/admin-outbox.service';
import { runReconciliation } from '@modules/reconciliation/services/reconciliation.service';


class AdminOutboxController {

  async listDLQEvents(req: Request, res: Response, next: NextFunction) {
    try {
        const eventType = typeof req.query.eventType === 'string' ? req.query.eventType : undefined;
        const limit = req.query.limit ? Math.min(Number(req.query.limit), 50) : 50;

        const events = await adminOutboxService.listDeadLetter({ eventType, limit });

        res.status(200).json({ 
          data: events, 
          meta: {
          count: events.length 
        }});
      } catch (err) {
          if (err instanceof ServiceError) {
          return next(
            new ProblemError({
              type: 'https://example.com/errors/dlq',
              title: err.status === 404 ? 'DLQ Event Not Found' : 'DLQ Event Lookup Failed',
              status: err.status,
              detail: err.message,
              instance: req.originalUrl,
            })
          );
        }
        return next(err);
      }
  }

  async replayDeadLetterEvent(req: Request, res: Response, next: NextFunction) {
    try {
      const eventId = req.params.eventId as string;
      const resetAttempts = Boolean(req.body?.resetAttempts ?? true);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;

      const result = await adminOutboxService.replayDeadLetterEvent({
        eventId,
        resetAttempts,
        reason,
      });

      res.status(200).json({ data: result.event, replayed: true });
    } catch (err) {
      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com/errors/dlq',
            title: 'Replay DLQ event Failed',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }
      return next(err);
    }
  }

  async runReconciliationasync(_req: Request, res: Response, next: NextFunction) {
    try {
      const report = await runReconciliation();
      res.status(report.healthy ? 200 : 409).json({ data: report });
    } catch (err) {
      next(err);
    }
  }
}

export const adminOutboxController = new AdminOutboxController();