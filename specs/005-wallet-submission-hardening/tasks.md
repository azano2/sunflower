# Tasks: Wallet Submission Hardening

**Input**: Design documents from `specs/005-wallet-submission-hardening/`

**Tests**: Test-first delivery is required by FR-012. Each behavior slice begins with a failing public-seam test and ends with focused regression execution.

## Phase 1: Setup and Baseline

**Purpose**: Freeze the known-good financial core and prepare repeatable delivery gates.

- [x] T001 Run the existing typecheck, lint, format, unit, integration, concurrency, bonus, Redis-off, open-handle, and coverage gates and record only the commands/status in `specs/005-wallet-submission-hardening/tasks.md` (baseline: all passed)
- [x] T002 Verify repository ignore rules cover environment files, dependencies, build output, coverage, and editor artifacts in `.gitignore` and `.dockerignore`

---

## Phase 2: Foundational Contract Fixtures

**Purpose**: Establish reusable assertions for durable effects and clean public contracts before changing behavior.

- [x] T003 Add reusable database-count and wallet-balance assertions for rejected commands in `tests/helpers/test-db.ts`
- [x] T004 Add reusable HTTP error-envelope and fixed-money assertions in `tests/helpers/test-app.ts`
- [x] T005 Protect the unchanged PostgreSQL debit, ledger, replay, settlement, and rollback invariants with the focused baseline suites in `tests/wallet.persistence.test.ts`, `tests/wallet.idempotency.test.ts`, `tests/wallet.concurrency.test.ts`, and `tests/wallet.rollback.test.ts` (baseline: all passed)

**Checkpoint**: Shared acceptance helpers exist and the protected financial core is green.

---

## Phase 3: User Story 1 - Preserve Exact Wallet Value (Priority: P1)

**Goal**: Accept only numeric amounts whose cents can be preserved exactly and reject every unsafe amount without durable effects.

**Independent Test**: Submit exact boundary and unsafe numeric amounts through HTTP, then reconcile wallet, ledger, idempotency, response, and replay state.

### Tests for User Story 1

- [x] T006 [P] [US1] Add failing value-object tests for exact cents, `1_000_000_000.00`, the first above-maximum value, non-finite values, over-precision values, zero, and negatives in `tests/wallet.unit.test.ts`
- [x] T007 [P] [US1] Add failing HTTP tests proving unsafe amounts use the validation envelope and create no wallet, ledger, or idempotency effects in `tests/wallet.contract.test.ts`
- [x] T008 [US1] Add failing persistence/replay coverage proving accepted boundary cents are identical in balance, ledger, response, and idempotent replay in `tests/wallet.persistence.test.ts` and `tests/wallet.idempotency.test.ts`

### Implementation for User Story 1

- [x] T009 [US1] Normalize validated numeric input through integral cents and enforce the explicit public maximum in `src/wallet/wallet.money.ts`
- [x] T010 [US1] Route every command DTO through the single exact-money validator and expose a stable validation message in `src/wallet/dto/is-money-amount.decorator.ts` and `src/wallet/dto/*.dto.ts`
- [x] T011 [US1] Update the executable amount schema, examples, and maximum in `specs/005-wallet-submission-hardening/contracts/openapi.yaml`
- [x] T012 [US1] Run the focused money, contract, persistence, idempotency, integration, and concurrency suites and mark their status in `specs/005-wallet-submission-hardening/tasks.md` (6 suites passed)

**Checkpoint**: Every accepted amount preserves exact cents; every unsafe amount has zero durable effect.

---

## Phase 4: User Story 2 - Observe a Coherent Balance (Priority: P2)

**Goal**: Make PostgreSQL the sole balance-read authority and remove stale cache-fill races.

**Independent Test**: Change authoritative wallet state independently of Redis and prove every newly started balance read returns the database value with Redis available or unavailable.

### Tests for User Story 2

- [x] T013 [P] [US2] Add a failing authoritative-balance regression that repeats post-commit reads while Redis contains an older value in `tests/wallet.balance.test.ts`
- [x] T014 [P] [US2] Add a Redis-unavailable balance contract case that still returns the authoritative value in `tests/wallet.contract.test.ts`

### Implementation for User Story 2

- [x] T015 [US2] Read balances directly from the wallet repository without cache lookup or population in `src/wallet/wallet-query.service.ts`
- [x] T016 [US2] Remove post-command balance-cache invalidation from the command path in `src/wallet/wallet-command.coordinator.ts` and `src/wallet/wallet-command.service.ts`
- [x] T017 [US2] Remove the balance-cache port, Redis adapter, and module provider from `src/wallet/ports/wallet-balance-cache.ts`, `src/wallet/infrastructure/redis/redis-wallet-balance-cache.ts`, and `src/wallet/wallet.module.ts`
- [x] T018 [US2] Replace cache-specific tests with authoritative balance and Redis-independence coverage in `tests/wallet.balance.test.ts` and update bonus/Redis-off scripts in `package.json`
- [x] T019 [US2] Run query, contract, integration, rate-limit, Redis-off, and concurrency suites and mark their status in `specs/005-wallet-submission-hardening/tasks.md` (typecheck and 7 focused suites passed)

**Checkpoint**: Balance responses come from PostgreSQL and Redis remains relevant only to optional rate limiting.

---

## Phase 5: User Story 3 - Match the Published Contract (Priority: P3)

**Goal**: Make all observable success and failure behavior match one executable public contract.

**Independent Test**: Exercise documented withdrawal, validation, authentication, idempotency, rate-limit, and replay cases and compare status, headers, body shape, and messages.

### Tests for User Story 3

- [x] T020 [P] [US3] Add failing exact withdrawal-message and required-header contract assertions in `tests/wallet.contract.test.ts`
- [x] T021 [P] [US3] Add failing malformed stored-replay coverage that expects `TEMPORARY_UNAVAILABLE` without leaking internal details in `tests/wallet.idempotency.test.ts`
- [x] T022 [P] [US3] Expand rate-limit assertions for the standard error envelope and `Retry-After` metadata in `tests/wallet.rate-limit.test.ts`

### Implementation for User Story 3

- [x] T023 [US3] Introduce operation-specific insufficient-funds errors while preserving bet behavior in `src/wallet/wallet.errors.ts` and `src/wallet/wallet-command.service.ts`
- [x] T024 [US3] Decode persisted idempotency outcomes defensively and translate malformed data to temporary unavailability in `src/wallet/wallet-command.processor.ts` and `src/wallet/wallet-http-response.mapper.ts`
- [x] T025 [US3] Align exception presentation, retry metadata, and OpenAPI error examples in `src/wallet/wallet-exception.filter.ts`, `src/wallet/wallet-http-response.mapper.ts`, and `specs/005-wallet-submission-hardening/contracts/openapi.yaml`
- [x] T026 [US3] Run contract, mapper, exception-filter, rate-limit, idempotency, and integration suites and mark their status in `specs/005-wallet-submission-hardening/tasks.md` (6 suites passed)

**Checkpoint**: Documented and executable HTTP behavior agree exactly.

---

## Phase 6: User Story 4 - Review and Run the Submission Quickly (Priority: P4)

**Goal**: Simplify ownership boundaries and provide one accurate clean-checkout evaluator path.

**Independent Test**: Trace a command through the documented owners, run setup and all gates from the root guide, and verify no stale source names or hard-coded test totals remain in evaluator-facing docs.

### Tests for User Story 4

- [x] T027 [P] [US4] Replace brittle source-text architecture checks with import-boundary and public-behavior assertions in `tests/wallet.architecture.unit.test.ts`
- [x] T028 [P] [US4] Rewrite processor transaction tests against its public processing seam and durable outcomes in `tests/wallet.idempotency.test.ts` and `tests/wallet.persistence.test.ts`
- [x] T029 [P] [US4] Add required-constructor and command-service behavior coverage before collapsing orchestration in `tests/wallet-command.service.unit.test.ts`

### Implementation for User Story 4

- [x] T030 [US4] Move normalization, wallet resolution, conflict translation, and operation dispatch into private command-service methods in `src/wallet/wallet-command.service.ts`
- [x] T031 [US4] Remove the coordinator provider and production class after all command paths pass in `src/wallet/wallet.module.ts` and `src/wallet/wallet-command.coordinator.ts`
- [x] T032 [US4] Remove test-only processor APIs and constructor fallbacks while requiring explicit dependencies in `src/wallet/wallet-command.processor.ts` and `src/wallet/wallet-exception.filter.ts`
- [x] T033 [US4] Replace ORM-owned application enums and decimal types with application-owned unions and Decimal.js boundaries in `src/wallet/wallet.types.ts`, `src/wallet/wallet-operation-results.ts`, `src/wallet/wallet-operation.logger.ts`, and `src/wallet/ports/wallet-repository.ts`
- [x] T034 [US4] Preserve the supplied brief in `ASSIGNMENT.md` and replace the root `README.md` with the concise clean-checkout setup, guarantees, API, architecture, and verification guide
- [x] T035 [US4] Remove stale evaluator-facing implementation diaries and duplicate plans from `docs/IMPLEMENTATION.md` and `docs/wallet-plan.md`
- [x] T036 [US4] Add PostgreSQL/Redis CI services and all static, migration, and test gates in `.github/workflows/ci.yml`
- [x] T037 [US4] Run focused unit, integration, idempotency, rollback, rate-limit, and concurrency suites after each ownership move and mark final status in `specs/005-wallet-submission-hardening/tasks.md` (typecheck and 8 focused suites passed)

**Checkpoint**: The production command path has four clear owners and the submission can be evaluated from one guide.

---

## Phase 7: Polish and Cross-Cutting Verification

**Purpose**: Finish documentation, prove clean setup, and execute all final quality gates.

- [x] T038 [P] Update the final architecture, invariants, concurrency/idempotency reasoning, cache-removal trade-off, and scale discussion in `DESIGN.md`
- [x] T039 [P] Search evaluator-facing files for obsolete coordinator/cache names, stale test totals, secret files, skipped tests, and undocumented prerequisites in `README.md`, `DESIGN.md`, `ASSIGNMENT.md`, `src/`, and `tests/` (clean; original assignment bonus wording preserved only in `ASSIGNMENT.md`)
- [x] T040 Validate migration and seed from a clean test database using only commands documented in `README.md` and record the status in `specs/005-wallet-submission-hardening/tasks.md` (3 migrations, 5 players, and 10 wallets verified)
- [x] T041 Run typecheck, Prisma validation, lint, format check, production dependency audit, unit, integration, concurrency, bonus, Redis-off, open-handle, and coverage gates and record their status in `specs/005-wallet-submission-hardening/tasks.md` (all gates passed)
- [x] T042 Repeat the concurrency suite and manually reconcile deposit, insufficient withdrawal, duplicate key, win, and rollback durable effects in `tests/wallet.concurrency.test.ts` and `tests/wallet.rollback.test.ts` (3 additional repetitions passed; durable assertions reconciled)
- [x] T043 Run Spec Kit convergence and append any remaining implementation work to `specs/005-wallet-submission-hardening/tasks.md` (converged with zero findings; no tasks appended)

---

## Dependencies and Execution Order

- Phase 1 precedes all behavior changes.
- Phase 2 provides acceptance helpers used by User Stories 1-3.
- User Story 1 is the correctness MVP and completes before optional-balance or architecture work.
- User Stories 2 and 3 can proceed independently after Phase 2, but both finish before final documentation.
- User Story 4 starts after command contracts are stable and finishes before Phase 7.
- `DESIGN.md` is intentionally updated in Phase 7 so it describes the final implementation rather than an intermediate state.

## Parallel Opportunities

- T006 and T007 can be authored in parallel before T008.
- T013 and T014 target independent seams.
- T020, T021, and T022 target independent contract areas.
- T027, T028, and T029 protect different refactor seams.
- T038 and T039 can run in parallel after implementation stabilizes.

## Implementation Strategy

1. Freeze the passing baseline.
2. Deliver exact money as the first independently verifiable vertical slice.
3. Remove the incoherent balance cache rather than adding distributed repair complexity.
4. Make the public contract executable.
5. Collapse only the redundant coordinator layer while leaving proven transaction SQL unchanged.
6. Package the result for a clean evaluator run, update `DESIGN.md` last, and converge until no task remains.
