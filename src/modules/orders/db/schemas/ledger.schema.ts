import {orders } from './order.schema';
import { pgTable, text, uuid, integer, timestamp, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';



export type LedgerDirection = 'debit' | 'credit';
export type SettlementStatus = 'settled' | 'failed';

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    outboxEventId: text('outbox_event_id').notNull(),
    accountCode: text('account_code').notNull(), // e.g. 'clearing:gateway', 'merchant:payable', 'platform:fee'
    direction: text('direction').$type<LedgerDirection>().notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('NGN'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ledger_entries_event_account_dir_uidx').on(
      table.outboxEventId,
      table.accountCode,
      table.direction
    ),
    index('ledger_entries_order_id_idx').on(table.orderId),
  ]
);

export const settlements = pgTable(
  'settlements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    outboxEventId: text('outbox_event_id').notNull().unique(),
    grossAmountCents: integer('gross_amount_cents').notNull(),
    feeCents: integer('fee_cents').notNull(),
    netAmountCents: integer('net_amount_cents').notNull(),
    currency: text('currency').notNull().default('NGN'),
    status: text('status').$type<SettlementStatus>().notNull().default('settled'),
    settledAt: timestamp('settled_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('settlements_order_id_idx').on(table.orderId)]
);