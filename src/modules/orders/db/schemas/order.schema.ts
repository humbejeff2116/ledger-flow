import { users } from '@modules/users/db/schemas';
import { sql } from 'drizzle-orm';
import { pgTable, text, uuid, integer, timestamp, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';

export type OrderStatus = 'pending_payment' | 'payment_failed' | 'paid' | 'settled' | 'failed';
export type OutboxStatus = 'pending' | 'processing' | 'published' | 'dead_letter';
// export type OutBoxEventType = 'order.created' | 'order.paid';

export const orders = pgTable(
  'orders',
  {
    id: uuid("id").primaryKey().defaultRandom(), 
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('NGN'),
    status: text('status').$type<OrderStatus>().notNull().default('pending_payment'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('orders_user_id_idx').on(table.userId)]
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    // id: text('id').primaryKey(),
    id: uuid("id").primaryKey().defaultRandom(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<OutboxStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(4),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    processingUntil: timestamp('processing_until', { withTimezone: true }),
    claimToken: text('claim_token'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    deadLetteredAt: timestamp('dead_lettered_at', { withTimezone: true }),
  },
  (table) => [
    index('outbox_claimable_idx')
      .on(table.nextAttemptAt, table.createdAt)
      .where(sql`${table.status} IN ('pending', 'processing')`),
  ]
);


export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    outboxEventId: uuid('outbox_event_id').notNull(),
    attemptNumber: integer('attempt_number').notNull(),
    status: text('status').$type<'succeeded' | 'failed'>().notNull(),
    providerRef: text('provider_ref'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('payment_attempts_outbox_event_uidx').on(table.outboxEventId),
    index('payment_attempts_order_id_idx').on(table.orderId),
  ]
);

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OutboxEvent = typeof outboxEvents.$inferSelect;