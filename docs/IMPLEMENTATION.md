# Player Wallet Service Implementation Guide

`README.md` is the original assignment brief and is intentionally kept unchanged. This document
contains the solution-specific setup, usage, architecture summary, implemented bonuses, and recorded
acceptance results. See [`DESIGN.md`](../DESIGN.md) for the full design rationale and trade-offs.

## Safe local verification

Use a dedicated database for destructive test runs:

```bash
docker compose exec -T postgres createdb -U postgres wallet_service_test
export DATABASE_URL='postgresql://postgres:postgres@localhost:5432/wallet_service_test?schema=public'
npx prisma migrate deploy
npm test
```

`npm run db:reset` drops all data in `DATABASE_URL`; never point it at a shared or production
database. Integration and concurrency tests create uniquely named fixtures and clean them after each
test, but they still require a migrated PostgreSQL database.

### Additional test scripts

| Command                    | Description                                             |
| -------------------------- | ------------------------------------------------------- |
| `npm run test:unit`        | Run database-free unit tests                            |
| `npm run test:integration` | Run real-PostgreSQL tests in one worker                 |
| `npm run test:concurrency` | Run the two-instance concurrency suite                  |
| `npm run test:bonus`       | Run rollback, Redis rate-limit, and Redis cache suites  |
| `npm run test:redis-off`   | Run all Redis-independent suites with Redis unavailable |
| `npm run test:diagnose`    | Run all tests with open-handle detection                |

## Implemented wallet structure

```text
src/wallet/
├── wallet.module.ts
├── wallet.controller.ts
├── wallet-command.service.ts
├── wallet-command.coordinator.ts
├── wallet-command.processor.ts
├── wallet-exception.filter.ts
├── ports/
│   ├── wallet-balance-cache.ts
│   └── wallet-request-limiter.ts
├── infrastructure/redis/
│   ├── redis-connection.ts
│   ├── redis-wallet-balance-cache.ts
│   └── redis-wallet-request-limiter.ts
└── dto/
    ├── deposit.dto.ts
    ├── withdraw.dto.ts
    ├── bet.dto.ts
    ├── win.dto.ts
    ├── get-balance.dto.ts
    └── get-transactions.dto.ts
```

## Correctness summary

- PostgreSQL is the financial authority. The idempotency claim, balance change, immutable ledger
  entry, and stored HTTP command result are committed in one database transaction.
- Debits use a conditional `UPDATE ... WHERE balance >= amount RETURNING balance`; database checks
  also reject negative balances and non-positive ledger amounts.
- Exact duplicate requests replay the stored status and body. Reusing a key for a different
  canonical request returns `409` without changing the wallet.
- Wins lock their referenced bet, and a partial unique index permits only one completed win per bet.
- Rollbacks lock the immutable original and append one uniquely constrained compensating entry.
- Controllers validate and delegate. Redis is never used for balance authorization, financial
  locking, or core idempotency correctness.
- Application services depend on narrow cache and request-limit ports; Redis adapters remain
  infrastructure details that may fail without weakening wallet writes.

## Redis configuration

Rate limiting is enabled by default for new commands. Completed idempotent replays and conflicts are
resolved from PostgreSQL before quota is consumed. Defaults are 100 requests per player and 10,000
per client IP in a 60-second fixed window. Rejections return `429 RATE_LIMITED` with `Retry-After`.

The optional balance endpoint uses a 30-second cache-aside value. Every committed command performs
best-effort post-commit invalidation. Reads fall back to PostgreSQL on a cache miss, malformed value,
or Redis outage. All settings are documented in [`.env.example`](../.env.example).

## Usage examples

```bash
export PLAYER_ID='<seeded-player-id>'

curl -X POST "http://localhost:3000/players/$PLAYER_ID/wallet/deposit" \
  -H 'X-API-Key: test-api-key' \
  -H 'X-Idempotency-Key: deposit-example-1' \
  -H 'Content-Type: application/json' \
  -d '{"amount":100,"currency":"SC"}'

curl "http://localhost:3000/players/$PLAYER_ID/wallet/transactions?currency=SC&page=1&limit=20" \
  -H 'X-API-Key: test-api-key'
```

Money values in responses, including transaction-history amounts, are serialized as fixed
two-decimal strings such as `"100.00"`.

### Balance read bonus

```http
GET /players/:id/wallet/balance?currency=SC
```

```json
{ "currency": "SC", "balance": "1065.00" }
```

This is a derived read optimization. Financial commands and their returned balances always use
PostgreSQL.

### Compensating rollback bonus

```http
POST /players/:id/wallet/rollback/:transactionId
X-Idempotency-Key: <unique-string>
```

Success uses the standard wallet transaction response with type `ROLLBACK` and the original transaction ID as
`referenceId`. Expected errors include `ALREADY_ROLLED_BACK`, `TRANSACTION_NOT_REVERSIBLE`,
`INSUFFICIENT_BALANCE`, and `TRANSACTION_NOT_FOUND`.

The original ledger row remains unchanged. Reversing a credit uses the same conditional-debit
guarantee; reversing a debit applies an atomic credit.

## Implemented bonus challenges

1. **Redis caching** — Authenticated balance reads use cache-aside with post-commit invalidation.
2. **Rollback endpoint** — Idempotent compensating entries reverse eligible transactions once.
3. **Rate limiting** — Atomic Redis counters enforce player/IP quotas and fail open on outage.
4. **Design document** — [`DESIGN.md`](../DESIGN.md) records invariants, trade-offs, failure handling,
   and 10x/100x evolution.

## Recorded acceptance results

The following results were verified on 2026-07-16 against PostgreSQL 16:

| Gate                                  | Result                                                  |
| ------------------------------------- | ------------------------------------------------------- |
| Migration history                     | 3/3 migrations applied from an empty database           |
| TypeScript build                      | Passed                                                  |
| Unit suite                            | 38/38 passed                                            |
| Integration/contract and bonus suites | 83/83 passed, single worker                             |
| Two-instance concurrency suite        | 6/6 passed, including ten isolated 20-debit repetitions |
| Full open-handle diagnostic           | 127/127 passed without `--forceExit`                    |
| Redis-stopped gate                    | 114/114 Redis-independent tests passed                  |

The seeded manual flow reconciled exactly:
`1000.00 + 100.00 - 50.00 - 10.00 + 25.00 = 1065.00`. The stored balance matched four durable
ledger rows. Automated command and concurrency fixtures also reconciled their final balances from
their documented opening balances and completed ledger deltas, including overspend, concurrent
credit, idempotency, cross-wallet, and one-win races.
