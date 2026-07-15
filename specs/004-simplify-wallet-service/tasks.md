# Tasks: Simplify Wallet Service

**Input**: Design documents from `specs/004-simplify-wallet-service/`

**Tests**: Existing tests are authoritative characterization evidence. Add structural assertions
first, observe the expected failure, make the smallest production reorganization, and retain every
existing behavioral assertion.

## Phase 1: Safety Baseline

**Purpose**: Prove the starting point and protect files outside the refactor boundary.

- [x] T001 Record hashes for `src/wallet/wallet-idempotency.executor.ts`,
      `src/wallet/infrastructure/prisma/prisma-wallet.repository.ts`, `prisma/schema.prisma`, and
      `prisma/migrations/` in `specs/004-simplify-wallet-service/implementation.md`
- [x] T002 Record the initial package dependency list and absence of Temporal in
      `specs/004-simplify-wallet-service/implementation.md`
- [x] T003 Run `npm run build`, `npm run lint`, and `npm run format:check`; record baseline results in
      `specs/004-simplify-wallet-service/implementation.md`
- [x] T004 Run `npm run test:unit` and record suite/test counts in
      `specs/004-simplify-wallet-service/implementation.md`
- [x] T005 Run `npm run test:integration`, `npm run test:concurrency`, and `npm run test:bonus`; record
      suite/test counts and environment status in `specs/004-simplify-wallet-service/implementation.md`
- [x] T006 Run `npm run test:redis-off` and `npm run test:diagnose`; record counts and open-handle
      status in `specs/004-simplify-wallet-service/implementation.md`

**Checkpoint**: Baseline is green or any environment-only limitation is explicit before production
edits.

---

## Phase 2: User Story 1 - Follow a Wallet Mutation as One Story (Priority: P1) 🎯 MVP

**Goal**: Separate cross-cutting mutation execution from operation-specific financial rules while
leaving the atomic database core unchanged.

**Independent Test**: Mutation entry points delegate once to a focused coordinator, all operation
rules remain named in `WalletService`, and mutation/idempotency/concurrency suites retain baseline
results.

### Tests for User Story 1

- [x] T007 [US1] Add failing ownership assertions for `WalletMutationCoordinator` and the reduced
      `WalletService` execution surface in `tests/wallet.architecture.unit.test.ts`

### Implementation for User Story 1

- [x] T008 [US1] Move the existing identity, transaction-scoped wallet resolution, conflict
      translation, win recovery, rollback execution envelope, and post-commit invalidation into
      `src/wallet/wallet-mutation.coordinator.ts`
- [x] T009 [US1] Refactor `src/wallet/wallet.service.ts` to retain public mutation use cases and
      operation-specific deposit, debit, win, and compensation rules while delegating once to
      `WalletMutationCoordinator`
- [x] T010 [US1] Register `WalletMutationCoordinator` and update mutation-service construction in
      `src/wallet/wallet.module.ts` and `tests/wallet.service.unit.test.ts`
- [x] T011 [US1] Run `npm run build`, `npm run test:unit`, and focused mutation suites
      `tests/wallet.integration.test.ts`, `tests/wallet.persistence.test.ts`,
      `tests/wallet.rollback.test.ts`, `tests/wallet.rate-limit.test.ts`, and
      `tests/wallet.idempotency.test.ts`; record results in
      `specs/004-simplify-wallet-service/implementation.md`
- [x] T012 [US1] Run `npm run test:concurrency` and record debit, credit, win, rollback, and
      cross-instance results in `specs/004-simplify-wallet-service/implementation.md`

**Checkpoint**: Mutation readability target is met and all atomic/idempotency/concurrency evidence
is unchanged.

---

## Phase 3: User Story 2 - Locate Each Responsibility Quickly (Priority: P2)

**Goal**: Give queries their own service and remove the test-only production pass-through.

**Independent Test**: Query behavior has one owner, mutation behavior has one owner, infrastructure
tests target the idempotency owner directly, and HTTP/read/idempotency behavior remains unchanged.

### Tests for User Story 2

- [x] T013 [US2] Add failing architecture assertions for `WalletQueryService`, controller dependency
      direction, and absence of `WalletService.executeIdempotently` in
      `tests/wallet.architecture.unit.test.ts`

### Implementation for User Story 2

- [x] T014 [P] [US2] Move transaction-history and cache-aside balance query behavior unchanged into
      `src/wallet/wallet-query.service.ts`
- [x] T015 [US2] Delegate GET routes to `WalletQueryService` and mutation routes to `WalletService` in
      `src/wallet/wallet.controller.ts`
- [x] T016 [US2] Register and export focused query/mutation providers in
      `src/wallet/wallet.module.ts`
- [x] T017 [US2] Split query and mutation construction without weakening assertions in
      `tests/wallet.service.unit.test.ts`
- [x] T018 [US2] Remove the test-only `WalletService.executeIdempotently` pass-through from
      `src/wallet/wallet.service.ts` and call the existing
      `WalletIdempotencyExecutor.executeWithTransaction` directly in
      `tests/wallet.idempotency.test.ts`
- [x] T019 [US2] Run `npm run build`, `npm run test:unit`, and focused
      `tests/wallet.contract.test.ts`, `tests/wallet.history.test.ts`, `tests/wallet.cache.test.ts`, and
      `tests/wallet.idempotency.test.ts`; record results in
      `specs/004-simplify-wallet-service/implementation.md`

**Checkpoint**: Responsibility ownership is explicit and all public/read/idempotency behavior is
unchanged.

---

## Phase 4: User Story 3 - Prove the Refactor Is Behavior-Preserving (Priority: P3)

**Goal**: Produce complete evidence that the structural change preserved every behavior and safety
constraint.

**Independent Test**: Every baseline gate passes with matching behavior assertions, protected files
match their initial hashes, and structural searches find no forbidden dependency or stale helper.

### Verification for User Story 3

- [x] T020 [US3] Run `npm run build`, `npm run lint`, and `npm run format:check`; record final results
      in `specs/004-simplify-wallet-service/implementation.md`
- [x] T021 [US3] Run `npm run test:unit`, `npm run test:integration`, `npm run test:concurrency`, and
      `npm run test:bonus`; record final suite/test counts in
      `specs/004-simplify-wallet-service/implementation.md`
- [x] T022 [US3] Run `npm run test:redis-off` and `npm run test:diagnose`; record final counts and
      open-handle status in `specs/004-simplify-wallet-service/implementation.md`
- [x] T023 [US3] Compare protected-file hashes and package dependencies with T001–T002; document zero
      changes in `specs/004-simplify-wallet-service/implementation.md`
- [x] T024 [US3] Search `src/`, `tests/`, and `package.json` for Temporal, forbidden Prisma/concrete
      infrastructure dependencies, skipped tests, `executeIdempotently`, `executeMutationWork`, and
      stale ownership; record results in `specs/004-simplify-wallet-service/implementation.md`
- [x] T025 [US3] Review changed responsibilities against
      `specs/004-simplify-wallet-service/contracts/behavior-preservation.md` and mark every task and
      implementation acceptance item complete in `specs/004-simplify-wallet-service/tasks.md` and
      `specs/004-simplify-wallet-service/implementation.md`

**Checkpoint**: All behavior, safety, dependency, and readability acceptance criteria have evidence.

---

## Dependencies & Execution Order

### Phase Dependencies

- Safety Baseline (T001–T006) blocks every production edit.
- User Story 1 (T007–T012) depends on the baseline and establishes the mutation coordinator.
- User Story 2 (T013–T019) depends on the coordinator because it finalizes service constructors and
  module/controller ownership.
- User Story 3 (T020–T025) depends on both structural stories.

### Within Each Story

- Structural assertions are written and observed failing before their production reorganization.
- Production moves are mechanical; no protected atomic-core file may be edited.
- Build and focused tests pass before proceeding to the next story.
- Full concurrency evidence is required after mutation coordination changes.

### Parallel Opportunities

- T014 can be prepared independently after T013 while mutation coordinator code is stable.
- Documentation/result recording can occur alongside completed command output, but database suites
  remain serial to avoid shared-environment interference.

## Implementation Strategy

1. Establish the complete safety baseline and protected hashes.
2. Deliver the P1 mutation-coordinator extraction as the smallest readability MVP.
3. Add the P2 query ownership and direct idempotency test seam.
4. Run the P3 full verification and protected-boundary comparison.
5. Stop immediately if any behavioral test changes outcome; fix the structural move before further
   refactoring.

## Task Format Validation

- Total tasks: 25
- User Story 1: 6 tasks
- User Story 2: 7 tasks
- User Story 3: 6 tasks
- Setup/safety baseline: 6 tasks
- Every task uses checkbox, sequential ID, appropriate story label, actionable description, and
  exact file path or verification artifact.

## Phase 5: Convergence

- [x] T026 Format `specs/004-simplify-wallet-service/implementation.md` and rerun
      `npm run format:check` per SC-002 / T020 (partial)
