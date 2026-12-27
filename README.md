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
```

## Key Engineering Patterns

- **Transactional Outbox:** Commits domain state (`orders`) and events (`outbox_events`) inside a single PostgreSQL transaction to prevent dual-write inconsistencies.
- **Lease-Fenced Crash Recovery:** Workers claim rows with `FOR UPDATE SKIP LOCKED`, a `processing_until` lease timeout, and a `claim_token` fencing guard so `kill -9` crashes are reclaimed safely without zombie overwrites.
- **Idempotency Everywhere:** API-level `idempotency_key` for orders, `outbox_event_id` uniqueness for `payment_attempts` and `settlements`, `(outbox_event_id, channel)` uniqueness for notifications, and deterministic BullMQ `jobId`s.
- **Exponential Backoff & Dead-Letter Queue (DLQ):** Retries failed events with jittered exponential backoff before moving poison messages to `dead_letter` for inspection and capped admin replay.
- **Double-Entry Ledger:** Settlement posts balanced debit and credit rows to `ledger_entries` (`clearing:gateway`, `merchant:payable`, `platform:fee`).
- **Lag-Aware Read Routing & Observability:** Supports `?consistency=strong`, compares primary/replica WAL LSNs (`pg_wal_lsn_diff`) to avoid idle false-positive lag, exposes `X-Read-Source` / `X-Replica-Lag-Ms` headers, and reports `ok` / `degraded` / `down` on `/health`.
- **Append-Only Audit Logs & Reconciliation:** Atomically records `audit_logs` inside business transactions and provides `GET /api/v1/admin/reconciliation` to detect unbalanced ledgers, missing settlements, stuck paid orders, and DLQ backlogs.
- **Push-Based Outbox Relay (Redis/BullMQ):** Decouples outbox capture from queue dispatch, enabling near-real-time execution and true pub/sub fan-out.

## Tech Stack

- **Runtime:** Node.js + TypeScript (`tsx`)
- **Framework:** Express
- **Database:** PostgreSQL 16 (Primary + Streaming Replica)
- **Pooling:** PgBouncer
- **ORM:** Drizzle ORM
- **Resilience:** Opossum Circuit Breaker
- **Queue / Broker:** Redis 7 + BullMQ

## Local Setup (Docker / WSL)

### 1. Clone & install dependencies

```bash
git clone https://github.com/humbejeff2116/ledger-flow.git
cd ledger-flow
pnpm install
```

### 2. Configure environment

Copy `.env.example` to `.env` and ensure PostgreSQL primary, replica, PgBouncer, and Redis URLs are set:

```bash
cp .env.example .env
```

### 3. Start infrastructure

```bash
docker compose up -d
```

### 4. Run database migrations

```bash
pnpm db:generate
pnpm db:migrate
```

### 5. Start the API, relay, and workers

```bash
pnpm start
pnpm start:outbox-relay
pnpm start:payment-worker
pnpm start:settlement-worker
pnpm start:notification-worker
```

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/orders` | Create an order with `Idempotency-Key` + atomic outbox event |
| `GET` | `/api/v1/orders/:id` | Fetch order (`?consistency=strong` routes to primary) |
| `GET` | `/api/v1/health` | Primary/replica health, recovery state, and WAL lag status |
| `GET` | `/api/v1/admin/outbox/dlq` | List dead-lettered outbox events |
| `POST` | `/api/v1/admin/outbox/:eventId/replay` | Atomically replay a DLQ event and reset order state |
| `GET` | `/api/v1/admin/reconciliation` | Verify ledger balance, settlement coverage, and DLQ counts |

## Chaos & Verification Tests

- **Mid-flight worker kill:** Run `kill -9 <worker_pid>` during payment processing; restart and confirm expired lease reclaim + idempotent completion.
- **Replica outage:** Run `docker stop postgres_replica`; confirm `GET /api/v1/health` reports `degraded` (`200`) and reads fall back to primary with `readSource: "primary"`.
- **Ledger balance invariant:** Confirm `SUM(debit) == SUM(credit)` per `outbox_event_id` in `ledger_entries` via `GET /api/v1/admin/reconciliation`.
