# Player Wallet Service

A concurrency-safe NestJS wallet API backed by PostgreSQL. The implementation focuses on the four
things that matter most for financial state: exact values, atomic balance and ledger updates,
database-enforced concurrency, and durable idempotency.

The supplied exercise is preserved unchanged in [ASSIGNMENT.md](ASSIGNMENT.md). Architecture
decisions and scale trade-offs are in [DESIGN.md](DESIGN.md).

## What is implemented

- Deposit, withdrawal, bet, win settlement, and paginated transaction history.
- Atomic balance mutation, immutable ledger insertion, and idempotency completion in one transaction.
- Conditional debit SQL that prevents negative balances under concurrent requests and across app instances.
- Durable replay of the original success or domain rejection for an exact duplicate request.
- Conflict detection when an idempotency key is reused for a different operation or payload.
- One completed win per bet and one completed rollback per original transaction, enforced in PostgreSQL,
  and a bet that is never both settled and reversed.
- Bonus rollback, authoritative balance, and Redis-backed rate-limit endpoints.
- Stable error envelopes, fixed two-decimal money responses, structured operation logs, and graceful Redis degradation.

The assignment's Redis balance-caching bonus was evaluated and declined on correctness grounds, not
skipped. A balance is the value that must not be stale, and cache-aside cannot promise that: a stalled
reader can repopulate a value a commit has already superseded, and invalidation failure adds a second
stale path. What it buys is one indexed primary-key lookup PostgreSQL already serves in well under a
millisecond, so `GET /balance` reads the wallet row directly and read-after-write is honest. Redis is
still used — fail-open — for rate limiting. The full reasoning is in [DESIGN.md](DESIGN.md).

## Clean setup

Prerequisites:

- Node.js 18 or newer
- Docker with Compose

From a clean checkout:

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

The API listens on `http://localhost:3000`. Verify it with:

```bash
curl http://localhost:3000/health
```

The seed command prints each generated player ID. Every seeded player has `SC` and `GC` wallets with
an opening balance of `1000.00`.

## API contract

Every wallet route requires:

```text
X-API-Key: test-api-key
```

Every mutating route also requires a non-empty `X-Idempotency-Key` of at most 255 characters.
Amounts are JSON numbers greater than zero, with at most two fractional digits, and no greater than
`1000000000.00`. Money in responses is always a fixed two-decimal string.

| Method | Route                                         | Purpose                                   |
| ------ | --------------------------------------------- | ----------------------------------------- |
| `POST` | `/players/:id/wallet/deposit`                 | Credit a wallet                           |
| `POST` | `/players/:id/wallet/withdraw`                | Debit if sufficient funds exist           |
| `POST` | `/players/:id/wallet/bet`                     | Debit and record a game ID                |
| `POST` | `/players/:id/wallet/win`                     | Credit one valid, unsettled bet           |
| `GET`  | `/players/:id/wallet/transactions`            | Return deterministic paginated history    |
| `GET`  | `/players/:id/wallet/balance`                 | Read the authoritative PostgreSQL balance |
| `POST` | `/players/:id/wallet/rollback/:transactionId` | Append a compensating transaction         |

Example deposit:

```bash
curl -X POST http://localhost:3000/players/PLAYER_ID/wallet/deposit \
  -H 'Content-Type: application/json' \
  -H 'X-API-Key: test-api-key' \
  -H 'X-Idempotency-Key: deposit-example-1' \
  -d '{"amount":100,"currency":"SC"}'
```

```json
{
  "transaction": {
    "id": "transaction-id",
    "type": "DEPOSIT",
    "amount": "100.00",
    "status": "COMPLETED"
  },
  "balance": "1100.00"
}
```

Errors use one shape:

```json
{ "error": "INSUFFICIENT_BALANCE", "message": "Wallet balance is insufficient for this withdrawal" }
```

An exact replay returns the stored status and body without another effect. Reusing the key with a
different request returns `409 IDEMPOTENCY_KEY_CONFLICT`; the key namespace is global, so this also
applies to a key reused across two players. A rate-limited request returns `429` with the same error
shape and a `Retry-After` header.

Rate limiting applies to the five mutating routes only — reads are not metered. The limiter runs
before any database work, so a replay or a `409` consumes quota like any other request: it is real
work arriving over the wire, and a limiter that ran after replay resolution would protect nothing.

## Correctness model

```mermaid
flowchart LR
  Client --> Guards[API key + rate limit + validation]
  Guards --> HTTP[WalletController]
  HTTP --> Service[WalletCommandService]
  Service --> Processor[WalletCommandProcessor]
  Processor --> Queries[wallet.queries]
  Queries --> DB[(PostgreSQL)]
  HTTP --> Query[WalletQueryService]
  Query --> Queries
  Guards -. quota check .-> Redis[(Redis)]
```

- `WalletRateLimitGuard` sheds abusive traffic before any database work.
- `WalletController` owns validated transport input and HTTP presentation.
- `WalletCommandService` owns command intent, eligibility, and financial policy.
- `WalletCommandProcessor` owns the bounded transaction, idempotency state, and replay ordering.
- `wallet.queries` owns conditional SQL, row locks, ledger writes, and known database conflicts. Its
  functions take their client first, so the processor passes its transaction and a reader passes the
  pooled service.
- `WalletQueryService` owns authoritative balance and history reads.
- `WalletExceptionFilter` is the only place an error becomes an HTTP response.

The critical debit is one PostgreSQL statement:

```sql
UPDATE "Wallet"
SET "balance" = "balance" - $amount
WHERE "id" = $walletId AND "balance" >= $amount
RETURNING "balance";
```

PostgreSQL serializes competing updates and re-evaluates the predicate after waiting. A database
check constraint independently rejects negative stored balances. The wallet update, ledger row,
idempotency outcome, and settlement reference all commit or roll back together.

## Verification

Tests use real PostgreSQL for persistence, concurrency, idempotency, rollback, and settlement
guarantees. They create isolated player fixtures and reconcile each wallet from its ledger.

For local verification, a dedicated test database is recommended:

```bash
docker compose exec -T postgres createdb -U postgres wallet_service_test
export DATABASE_URL='postgresql://postgres:postgres@localhost:5432/wallet_service_test?schema=public'
npx prisma migrate deploy
```

Run all gates:

```bash
npx tsc --noEmit
npm run lint
npm run format:check
npm audit --omit=dev --audit-level=high
npm run test:unit
npm run test:integration
npm run test:concurrency
npm run test:bonus
npm run test:redis-off
npm run test:diagnose
npm test -- --coverage
```

The focused scripts are conveniences; `npm test` runs the complete suite. `test:redis-off` proves
that financial correctness and authoritative balance reads do not depend on Redis. `test:diagnose`
adds `--detectOpenHandles`; because it also changes test timing, it is worth running as a second
opinion on the concurrency suite rather than only as a leak check.

## Configuration

| Variable                         | Purpose                              | Example/default          |
| -------------------------------- | ------------------------------------ | ------------------------ |
| `DATABASE_URL`                   | PostgreSQL connection                | See `.env.example`       |
| `API_KEY`                        | Wallet route credential              | `test-api-key`           |
| `REDIS_URL`                      | Optional rate-limit store            | `redis://127.0.0.1:6379` |
| `WALLET_RATE_LIMIT_ENABLED`      | Enable optional limiter              | `true`                   |
| `WALLET_RATE_LIMIT_PLAYER_MAX`   | Per-player window maximum            | `100`                    |
| `WALLET_RATE_LIMIT_IP_MAX`       | Per-IP window maximum                | `10000`                  |
| `WALLET_RATE_LIMIT_WINDOW_MS`    | Fixed-window duration                | `60000`                  |
| `WALLET_TRANSACTION_MAX_WAIT_MS` | Prisma transaction acquisition bound | `2000`                   |
| `WALLET_TRANSACTION_TIMEOUT_MS`  | Transaction duration bound           | `5000`                   |
| `WALLET_LOCK_TIMEOUT_MS`         | PostgreSQL lock wait bound           | `2000`                   |

Never use the development database for destructive experiments. `.env` is ignored; only
`.env.example` belongs in source control.

## Deliberate scope choices

- JSON numeric amounts are retained for contract compatibility, but the public maximum is narrower
  than `DECIMAL(18,2)` so accepted cents are not silently rounded by JavaScript.
- PostgreSQL remains the only financial authority. Redis failure cannot authorize or block a wallet effect.
- Persistence is a module of client-first functions rather than a repository port. One implementation
  did not earn an interface, and the port's own main consumer had to bypass it to get a
  transaction-scoped client. The service does not add CQRS, a command bus, distributed locks, queues,
  or speculative microservices. [DESIGN.md](DESIGN.md) records what was rejected and why.
- At higher scale, ledger partitioning, read replicas for history, an outbox for downstream events,
  and a separately designed versioned cache would be considered only with measured need. See [DESIGN.md](DESIGN.md).
