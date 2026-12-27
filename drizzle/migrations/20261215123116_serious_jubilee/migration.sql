ALTER TABLE "outbox_events" ADD COLUMN "processing_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "claim_token" text;