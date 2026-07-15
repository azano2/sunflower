# Tasks: Wallet Architecture Boundaries

**Input**: Design documents from `specs/003-wallet-architecture-boundaries/`
**Method**: Red-green-refactor; existing tests remain byte-for-byte unchanged.

## Phase 1: Safety Baseline

- [x] T001 Record existing test hashes and baseline build/lint/test results in the implementation log
- [x] T002 Verify all feature checklists are complete before production edits

## Phase 2: Foundational Contracts

- [x] T003 [P] Add failing repository contract and error-translation tests in new test files
- [x] T004 [P] Add failing dependency-boundary and provider-wiring tests in new test files
- [x] T005 Define wallet persistence records and `WalletRepository` port in `src/wallet/ports/wallet-repository.ts`
- [x] T006 Implement `PrismaWalletRepository` in `src/wallet/infrastructure/prisma/prisma-wallet.repository.ts`
- [x] T007 Register the repository provider in `src/wallet/wallet.module.ts`

## Phase 3: User Story 1 - Persistence-Free Use Cases (P1)

**Goal**: Wallet orchestration reads in wallet terminology and contains no persistence technology.

**Independent Test**: `WalletService` decisions run with repository substitutes and no database connection.

- [x] T008 [US1] Change idempotent work to receive a transaction-scoped repository in `src/wallet/wallet-idempotency.executor.ts`
- [x] T009 [US1] Migrate wallet reads and mutations to `WalletRepository` in `src/wallet/wallet.service.ts`
- [x] T010 [US1] Remove Prisma imports, raw SQL, and generated persistence types from `src/wallet/wallet.service.ts`
- [x] T011 [US1] Run build, new unit tests, and unchanged unit tests

## Phase 4: User Story 2 - Explicit Error Ownership (P2)

**Goal**: Known persistence conflicts translate once; unknown failures propagate unchanged.

**Independent Test**: Adapter tests distinguish the completed-win conflict from unrelated failures.

- [x] T012 [US2] Move completed-win conflict recognition into `src/wallet/infrastructure/prisma/prisma-wallet.repository.ts`
- [x] T013 [US2] Remove redundant application catches and retain only recovery catches in wallet orchestration files
- [x] T014 [US2] Verify safe error envelopes and ambiguous-commit recovery with focused and existing tests

## Phase 5: User Story 3 - Enforced Boundaries (P3)

**Goal**: Automated checks prevent persistence imports from re-entering application/transport code.

**Independent Test**: Boundary test passes for current imports and fails against a forbidden fixture rule.

- [x] T015 [US3] Complete source import-boundary coverage in the new architecture test
- [x] T016 [US3] Document dependency direction and error ownership in `DESIGN.md`

## Phase 6: Verification and Convergence

- [x] T017 Run build, formatting check, lint, unit, integration, concurrency, bonus, Redis-off, and full suites
- [x] T018 Compare existing test hashes and confirm no existing test file changed
- [x] T019 Inspect source for forbidden Prisma/infrastructure imports and unsafe or redundant catches
- [x] T020 Reconcile spec, plan, tasks, constitution, README, and implementation; mark every task complete

## Dependencies

- T001–T002 gate all edits.
- T003–T004 establish failing evidence before T005–T010.
- T005–T007 establish the injectable boundary before service migration.
- US2 follows US1 because infrastructure conflict translation replaces application inspection.
- US3 and documentation follow the settled dependency direction.
- T017–T020 gate completion.

## Parallel Opportunities

- T003 and T004 affect separate new test files.
- Repository contract design and test-fixture preparation may proceed independently before adapter wiring.

## MVP

Complete through User Story 1, then run its checkpoint before error and enforcement refinements.
