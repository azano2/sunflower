# Tasks: Clean Wallet Code

**Input**: Design documents from `specs/002-clean-wallet-code/`

**Tests**: Existing tests are immutable by explicit user constraint and serve as characterization
tests. No task may create, modify, rename, or delete a test file.

## Phase 1: Safety Baseline

- [x] T001 Record hashes of all existing test files before implementation
- [x] T002 Run the existing build and unit suite to establish baseline behavior

## Phase 2: User Story 1 - Understand Wallet Behavior Quickly (Priority: P1)

**Goal**: Separate deterministic presentation/configuration policy from orchestration.

**Independent Test**: Build and unchanged automated tests pass; duplicate parsing search is clean.

- [x] T003 [P] [US1] Add positive integer configuration helper in src/common/configuration/positive-integer-configuration.ts
- [x] T004 [P] [US1] Add pure HTTP outcome mapping helpers in src/wallet/wallet-response.ts
- [x] T005 [US1] Replace repeated environment parsing in src/wallet/wallet-idempotency.executor.ts
- [x] T006 [P] [US1] Replace repeated environment parsing in src/wallet/infrastructure/redis/redis-wallet-balance-cache.ts
- [x] T007 [P] [US1] Replace repeated environment parsing in src/wallet/infrastructure/redis/redis-wallet-request-limiter.ts
- [x] T008 [US1] Replace response construction responsibilities in src/wallet/wallet.service.ts

## Phase 3: User Story 2 - Diagnose Operations by Severity (Priority: P2)

**Goal**: Make structured operational events useful at standard severity thresholds.

**Independent Test**: Existing success logger test passes and build verifies all severity calls.

- [x] T009 [US2] Route operation records by HTTP outcome level in src/wallet/wallet-operation.logger.ts
- [x] T010 [US2] Replace bootstrap console logging with contextual logging in src/main.ts

## Phase 4: Verification and Convergence

- [x] T011 Run npm run build and npm run test:unit
- [x] T012 Run the complete unchanged test suite with required services available
- [x] T013 Verify all test file hashes are unchanged
- [x] T014 Inspect production code for duplicate configuration parsing, unsafe logs, and stale names
- [x] T015 Reconcile implementation against spec.md, plan.md, and this task list

## Dependencies & Execution Order

- T001-T002 establish the immutable safety baseline.
- T003-T004 are independent helper additions.
- T005-T008 depend on their corresponding helper.
- T009-T010 are independent after baseline.
- T011-T015 follow all implementation tasks.

## Implementation Strategy

Complete the response/configuration extraction first, then logging, then run increasingly broad
verification. Stop and revert only the relevant production edit if unchanged behavior fails.
