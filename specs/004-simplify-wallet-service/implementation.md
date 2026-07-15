# Implementation Evidence: Simplify Wallet Service

**Date**: 2026-07-16
**Status**: Complete

## Protected Atomic-Core Baseline

| File                                                                | SHA-256 before refactor                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `src/wallet/wallet-idempotency.executor.ts`                         | `d7348f64e05ffaf171f6dd2026e84d5629e43eb068d73d630a7b8b4849b04acb` |
| `src/wallet/infrastructure/prisma/prisma-wallet.repository.ts`      | `25e704e9cb8aa37da3c95145837010e9706999e523fedc395a1e29aab0136415` |
| `prisma/schema.prisma`                                              | `ffce0cd5d4770c1709391eb0fbea2880f06b827ceec1b8763547ba202191c5cc` |
| `prisma/migrations/20260219083116_init/migration.sql`               | `7a5101a504cb452485c90158006760e19e4e988685929a56aaafefb6a7b9e31f` |
| `prisma/migrations/20260715143000_wallet_invariants/migration.sql`  | `bc1cf270fe85f72535f74068b08d8e25db42e6233141561e13cf67f0267ee2b4` |
| `prisma/migrations/20260715190000_rollback_invariant/migration.sql` | `b63cd1709ddf5781c41aa954803ea0378a7a02d9eb4491938ea7a98f1565f248` |
| `prisma/migrations/migration_lock.toml`                             | `99836963713b4f5b269ad49af0ed3d7b0b2e336115c2f92dc9ac683d139d0900` |

These files are outside the implementation edit set. Final hashes must match exactly.

## Dependency Baseline

- Runtime dependencies: 10
- Development dependencies: 15
- `package.json`, `package-lock.json`, `src/`, and `tests/` contain no `Temporal` or `@temporalio`
  dependency/reference before implementation.
- PostgreSQL 16 and Redis 7 containers were healthy before the test baseline.

## Pre-Change Verification

| Gate                       | Result                                                     |
| -------------------------- | ---------------------------------------------------------- |
| `npm run build`            | Passed                                                     |
| `npm run lint`             | Passed                                                     |
| `npm run format:check`     | Passed after formatting new Spec Kit artifacts only        |
| `npm run test:unit`        | 7/7 suites, 50/50 tests passed                             |
| `npm run test:integration` | 9/9 suites, 83/83 tests passed                             |
| `npm run test:concurrency` | 1/1 suite, 6/6 tests passed                                |
| `npm run test:bonus`       | 3/3 suites, 28/28 tests passed                             |
| `npm run test:redis-off`   | 15/15 suites, 126/126 tests passed                         |
| `npm run test:diagnose`    | 17/17 suites, 139/139 tests passed; no open-handle failure |

Concurrency baseline includes exact overspend prevention, ten isolated twenty-debit repetitions,
concurrent credits, idempotency identity races, independent-wallet progress, and one-win uniqueness.
Expected exception-filter error logs were emitted by tests that deliberately inject unexpected
failures; all assertions passed.

## Incremental Verification

### User Story 1: mutation coordination

- Structural test failed first because `wallet-mutation.coordinator.ts` did not exist.
- Added the focused coordinator and moved only the existing application execution envelope.
- `WalletService` retains deposit, debit, bet, win, and rollback financial rules.
- Build passed.
- Unit suites: 7/7, 51/51 tests passed (one new structural assertion).
- Focused mutation suites: 5/5, 45/45 tests passed.
- Concurrency suite: 1/1, 6/6 tests passed with matching debit, credit, idempotency identity,
  independent-wallet, and one-win outcomes.
- Expected exception-filter logs from deliberately injected infrastructure failure remained present.

### User Story 2: query and test-seam ownership

- Structural test failed first because `wallet-query.service.ts` did not exist.
- Moved history and cache-aside balance reads unchanged to `WalletQueryService`.
- `WalletController` now delegates GET operations to the query owner and mutations to
  `WalletService`.
- Removed `WalletService.executeIdempotently`; idempotency integration tests call the existing
  `WalletIdempotencyExecutor.executeWithTransaction` owner directly.
- Build passed.
- Unit suites: 7/7, 54/54 tests passed (three additional structural cases from expanded ownership
  assertions).
- Focused contract/history/cache/idempotency suites: 4/4, 42/42 tests passed.
- `wallet.service.ts` is 196 focused mutation lines versus 386 mixed-responsibility baseline lines.

## Final Verification

| Gate                       | Final result                                               |
| -------------------------- | ---------------------------------------------------------- |
| `npm run build`            | Passed                                                     |
| `npm run lint`             | Passed                                                     |
| `npm run format:check`     | Passed                                                     |
| `npm run test:unit`        | 7/7 suites, 54/54 tests passed                             |
| `npm run test:integration` | 9/9 suites, 83/83 tests passed                             |
| `npm run test:concurrency` | 1/1 suite, 6/6 tests passed                                |
| `npm run test:bonus`       | 3/3 suites, 28/28 tests passed                             |
| `npm run test:redis-off`   | 15/15 suites, 130/130 tests passed                         |
| `npm run test:diagnose`    | 17/17 suites, 143/143 tests passed; no open-handle failure |

The four additional final diagnostic tests are structural assertions added test-first; all 139
pre-existing diagnostic tests remain present and passing.

## Protected-Boundary Comparison

- Every protected file hash matches the pre-refactor value exactly.
- `wallet-idempotency.executor.ts` is unchanged.
- `prisma-wallet.repository.ts` is unchanged.
- Prisma schema and all migrations are unchanged.
- `package.json` and `package-lock.json` were not edited; dependency counts remain 10 runtime and 15
  development dependencies.
- No Temporal or `@temporalio` reference exists in `package.json`, `package-lock.json`, `src/`, or
  `tests/`.

## Structural Acceptance

- [x] Mutation orchestration has one focused owner with distinct preparation, execution, recovery,
      conflict, wallet-resolution, and post-commit names.
- [x] `WalletService` contains only mutation entry points and financial operation rules.
- [x] `WalletQueryService` contains transaction-history and cache-aside balance reads.
- [x] `WalletController` delegates commands and queries to their focused owners.
- [x] Infrastructure idempotency tests call `WalletIdempotencyExecutor` directly.
- [x] No `WalletService.executeIdempotently`, `executeMutationWork`, or
      `executeHandlingIdempotencyConflict` production helper remains.
- [x] No application service or controller imports Prisma or concrete infrastructure.
- [x] No test uses `.skip()` or `.only()`.
- [x] Protected SQL, lock, transaction, idempotency, schema, and migration boundaries are unchanged.
- [x] Behavior-preservation contract reviewed with no exception.
