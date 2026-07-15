# Validation Quickstart: Simplify Wallet Service

## Prerequisites

- Node.js 18+
- Dependencies installed
- PostgreSQL test database migrated
- Redis available for cache/rate-limit suites; Redis-independent validation is also required

Use a dedicated test database as described in `docs/IMPLEMENTATION.md`.

## Baseline

Before production edits:

```bash
npm run build
npm run lint
npm run format:check
npm run test:unit
npm run test:integration
npm run test:concurrency
npm run test:bonus
npm run test:redis-off
npm run test:diagnose
```

Record pass counts and any environment-related failure separately. A baseline behavior failure must
be resolved or documented before judging the refactor.

## Incremental Checks

After query extraction:

```bash
npm run build
npm run test:unit
npx jest --runInBand tests/wallet.contract.test.ts tests/wallet.history.test.ts tests/wallet.cache.test.ts
```

After mutation coordinator extraction:

```bash
npm run build
npx jest --runInBand tests/wallet.service.unit.test.ts tests/wallet.integration.test.ts tests/wallet.idempotency.test.ts tests/wallet.rollback.test.ts tests/wallet.rate-limit.test.ts tests/wallet.persistence.test.ts
```

## Final Gate

Repeat every baseline command. Expected result: all gates pass with the same behavior assertions;
no test is skipped or weakened.

Run structural searches:

```bash
rg -n "executeIdempotently|executeMutationWork|Temporal|@temporalio" src tests package.json
rg -n "from ['\"].*infrastructure/|PrismaService|Prisma\.TransactionClient" src/wallet/wallet.service.ts src/wallet/wallet-query.service.ts src/wallet/wallet.controller.ts
```

Expected:

- No `WalletService.executeIdempotently` or `executeMutationWork` remains.
- No Temporal dependency or source exists.
- Controller and application services contain no concrete infrastructure or Prisma transaction type.
- Prisma schema, migrations, idempotency executor, and Prisma wallet repository have no feature
  changes.
