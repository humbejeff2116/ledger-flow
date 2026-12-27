# LedgerFlow

A modular, high-resiliency order, payment, and settlement pipeline built with **TypeScript, Node.js, Express, Drizzle ORM, PostgreSQL (Primary-Replica), PgBouncer, Opossum, and Redis/BullMQ**.

LedgerFlow demonstrates production backend reliability patterns for financial workflows—from zero-dual-write event capture to crash-safe workers, double-entry ledger accounting, lag-aware read routing, and automated reconciliation.

## Architecture Overview

```text
Client
  │
  ▼
Express API
  ├── Writes ──► PgBouncer ──► PostgreSQL Primary (orders + outbox_events + audit_logs)
  └── Reads  ──► Opossum Breaker ──► PostgreSQL Replica (or Primary via ?consistency=strong / lag guard)
                                         ▲
                                         │ Streaming Replication (WAL)
                               PostgreSQL Primary
                                         │
                                         ▼ (FOR UPDATE SKIP LOCKED + lease fencing)
                                   Outbox Relay
                                         │
                                         ▼ (deterministic jobId)
                                   Redis / BullMQ
                         ┌───────────────┼───────────────┐
                         ▼               ▼               ▼
                  Payment Worker  Settlement Worker  Notification Worker
                   (order.created)  (order.paid)      (order.paid / settled)
