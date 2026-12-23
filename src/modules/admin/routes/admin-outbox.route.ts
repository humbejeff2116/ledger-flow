import { Router, type Request, type Response, type NextFunction } from 'express';
import { outboxAdminRepository } from '@modules/orders/db/repository/outbox.repo';
import { adminOutboxController } from '../controllers/admin-outbox.controller';

export const adminOutboxRouter = Router();

// NOTE:
// Gotcha to keep in mind: Replaying order.created is safe because your payment_attempts 
// table is keyed on outbox_event_id—a replayed event gets a fresh outbox_events.id, so if 
// you ever want order-level charge deduplication against a real payment gateway, add a 
// separate provider_charge_key / orders.status = 'paid' guard before calling the gateway.

// Guard with an admin API key / middleware in real deployments
adminOutboxRouter.get('/outbox/dlq', adminOutboxController.listDLQEvents);

adminOutboxRouter.post('/outbox/:eventId/replay', adminOutboxController.replayDeadLetterEvent);
