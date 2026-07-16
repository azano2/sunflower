# Quickstart: Validate Wallet Submission Hardening

This guide defines the clean-checkout acceptance path for the feature. It is not the final root README.

## Prerequisites

- Node.js 18 or newer
- Docker with Compose

## Clean setup

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run db:migrate
npm run db:seed
```

For destructive tests, use a dedicated database rather than the seeded development database:

```bash
docker compose exec -T postgres createdb -U postgres wallet_service_test
export DATABASE_URL='postgresql://postgres:postgres@localhost:5432/wallet_service_test?schema=public'
npx prisma migrate deploy
```

## Verification gates

```bash
npx tsc --noEmit
npm run lint
npm run format:check
npm run test:unit
npm run test:integration
npm run test:concurrency
npm run test:bonus
npm run test:redis-off
npm run test:diagnose
npm test -- --coverage
```

## Required manual scenarios

1. Deposit and replay the same idempotency key; responses match and one ledger row exists.
2. Reuse the key with a changed amount; receive `409 IDEMPOTENCY_KEY_CONFLICT` and no second effect.
3. Submit two concurrent `100.00` debits against `150.00`; one succeeds, one is insufficient, final
   balance is `50.00`.
4. Submit the maximum supported amount and the first amount above it; the first is exact and the
   second has no durable effect.
5. Complete a command and immediately read balance; the authoritative new balance is returned with
   Redis running or stopped.
6. Settle the same bet concurrently; exactly one win succeeds.
7. Follow one rollback and reconcile opening balance plus completed ledger deltas.

## Documentation acceptance

Before submission, verify that root `README.md` alone explains environment setup, implemented scope,
architecture, all verification commands, and where to find the original assignment. Search all
evaluator-facing documentation for obsolete class names and hard-coded test totals.
