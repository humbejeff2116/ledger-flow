import { pgTable, text, timestamp, jsonb, index, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export type NotificationChannel = 'email' | 'webhook' | 'sms';
export type NotificationStatus = 'sent' | 'failed';

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: text('entity_type').notNull(), // e.g. 'order', 'outbox_event', 'settlement'
    entityId: uuid('entity_id').notNull(),
    action: text('action').notNull(), // e.g. 'order.paid', 'order.settled', 'dlq.replayed'
    actor: text('actor').notNull().default('system'), // e.g. 'payment_worker', 'settlement_worker', 'admin'
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_entity_idx').on(table.entityType, table.entityId),
    index('audit_logs_created_at_idx').on(table.createdAt),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id').notNull(),
    outboxEventId: uuid('outbox_event_id').notNull(),
    channel: text('channel').$type<NotificationChannel>().notNull(),
    recipient: text('recipient').notNull(),
    template: text('template').notNull(), // e.g. 'payment_receipt', 'settlement_complete'
    status: text('status').$type<NotificationStatus>().notNull().default('sent'),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Prevents duplicate notifications even if the worker crashes and replays the event
    uniqueIndex('notifications_event_channel_uidx').on(table.outboxEventId, table.channel),
    index('notifications_order_id_idx').on(table.orderId),
  ]
);
