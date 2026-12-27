ALTER TABLE "outbox_events" ALTER COLUMN "aggregate_id" SET DATA TYPE uuid USING "aggregate_id"::uuid;--> statement-breakpoint
ALTER TABLE "payment_attempts" ALTER COLUMN "outbox_event_id" SET DATA TYPE uuid USING "outbox_event_id"::uuid;--> statement-breakpoint
ALTER TABLE "ledger_entries" ALTER COLUMN "outbox_event_id" SET DATA TYPE uuid USING "outbox_event_id"::uuid;--> statement-breakpoint
ALTER TABLE "settlements" ALTER COLUMN "outbox_event_id" SET DATA TYPE uuid USING "outbox_event_id"::uuid;--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "entity_id" SET DATA TYPE uuid USING "entity_id"::uuid;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "order_id" SET DATA TYPE uuid USING "order_id"::uuid;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "outbox_event_id" SET DATA TYPE uuid USING "outbox_event_id"::uuid;