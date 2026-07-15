# Validation Quickstart: Concurrent Player Wallet Service

This guide validates the implemented core wallet service against a real PostgreSQL database.

## Prerequisites

- Node.js 18+
- Docker and Docker Compose
- Free local ports 3000, 5432, and 6379
- `.env` with `DATABASE_URL` and optional `API_KEY`

## Clean Setup

```bash
docker compose up -d postgres redis
npm install
npm run db:reset
npm run build
npm test
```

The build and all health, contract, integration, idempotency, settlement, pagination, and concurrency
tests should pass. Do not use `db:reset` against a shared or non-test database.

## Manual Core Smoke Test

Obtain a seeded player ID from Prisma Studio or the seed output, then start the service:

```bash
npm run dev
```

Use the same `X-API-Key` configured for the service and a fresh idempotency key for each new effect.
Validate in order:

1. Deposit `100.00 SC`; expect `200`, one `DEPOSIT`, balance `1100.00`.
2. Repeat the identical request and key; expect the same status and JSON body and no second entry.
3. Reuse that key with a different amount; expect `409 IDEMPOTENCY_KEY_CONFLICT`.
4. Withdraw `50.00 SC`; expect balance `1050.00`.
5. Bet `10.00 SC`; record its transaction ID.
6. Win `25.00 SC` referencing the bet; expect balance `1065.00`.
7. Win again with a new key; expect `400 BET_ALREADY_SETTLED`.
8. Request transaction history; expect stable newest-first order and correct pagination.

Contract details live in [contracts/openapi.yaml](contracts/openapi.yaml).

## Automated Concurrency Gate

The implemented `tests/wallet.concurrency.test.ts`:

1. Proves the `150.00` two-request overspend boundary: one `100.00` debit succeeds, one fails, and
   the reconciled balance is `50.00`.
2. Starts twenty independent `10.00` HTTP debits against `100.00` before awaiting results.
3. Asserts ten successes, ten `INSUFFICIENT_BALANCE` failures, balance `0.00`, and ten debit rows.
4. Repeats that twenty-request boundary on ten isolated wallets.
5. Runs separate twenty-request credit and one-bet settlement races plus a two-identity key race;
   the idempotency suite adds the twenty-request identical-key race.
6. Reconciles every tested stored balance from its opening balance and durable ledger effects.
7. Routes the races across two independent Nest applications/Prisma pools sharing PostgreSQL. A
   test-only interceptor barrier releases the arrived requests together, proving overlap without
   timing sleeps or production-only synchronization code.

An optional deeper database test may pre-hold the target wallet row lock from another connection,
start the HTTP requests, observe PostgreSQL lock waiters, and then release it.

## Checkpoints

- Core tests pass before running any bonus test suite.
- Redis can be stopped and core wallet correctness must continue to pass.
- Injected transaction failures leave balance, ledger, settlement, and idempotency state unchanged.
- No test process relies on `forceExit` to hide leaked applications or database clients once test
  cleanup is complete.
