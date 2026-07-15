---
description: 'Test-first, dependency-ordered implementation backlog for the concurrent wallet'
---

# Tasks: Concurrent Player Wallet Service

**Input**: Design documents from `specs/001-player-wallet-service/`

**Prerequisites**: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/openapi.yaml`,
`quickstart.md`

**Tests**: Mandatory. For each behavior, write the failing test, observe the expected failure,
implement the smallest change, then refactor. Financial concurrency tests use real PostgreSQL.

**Scope rule**: Complete Phases 1–8 and the Core Acceptance Gate before selecting any Phase 9 bonus.

## Format: `[ID] [P?] [Story?] Description`

- **[P]**: May run in parallel because it changes a different file and has no incomplete dependency.
- **[Story]**: Maps to the numbered user story in `spec.md`.
- Each task names the primary file it creates or changes and its requirement/acceptance trace.

## Phase 1: Baseline and Test Infrastructure

**Purpose**: Establish reproducible real-database tests without changing wallet behavior.

- [x] T001 Record the current build/test baseline and replace routine forced-exit test configuration with explicit unit and single-worker integration scripts in `package.json` and `jest.config.ts` (Constitution IV)
- [x] T002 Create committed-fixture and dependency-ordered cleanup helpers using the test database in `tests/helpers/test-db.ts` (FR-025)
- [x] T003 [P] Create a reusable full Nest application factory that applies production pipes/filters and supports independent app instances in `tests/helpers/test-app.ts` (FR-025)
- [x] T004 [P] Create a hard-deadline test-only request arrival barrier interceptor in `tests/helpers/concurrency-barrier.interceptor.ts` (FR-026)
- [x] T005 Update baseline health and API-key tests to use the shared application lifecycle without changing their assertions in `tests/health.test.ts` (FR-002)

**Checkpoint**: Existing health/auth tests and the build run without leaked application or Prisma handles; wallet routes remain stubs.

---

## Phase 2: Persistence and Idempotency Foundation

**Purpose**: Put financial invariants and durable replay storage in place before endpoint work.

**⚠️ CRITICAL**: No wallet mutation implementation begins before this phase passes.

- [x] T006 Write failing real-PostgreSQL tests for non-negative wallet balance, positive transaction amount, unique idempotency identity, stable history index assumptions, and one-win-per-bet uniqueness in `tests/wallet.persistence.test.ts` (FR-008, FR-012, FR-016)
- [x] T007 Add `IdempotencyRecord`, operation/status enums, and the one-to-one transaction relation in `prisma/schema.prisma` (FR-003..008)
- [x] T008 Add customized SQL checks, history index, completed-win partial unique index, and safe relation migration in `prisma/migrations/20260715143000_wallet_invariants/migration.sql` (FR-008, FR-012, FR-016, FR-019)
- [x] T009 Regenerate Prisma Client and make all persistence invariant tests pass without weakening assertions in `prisma/schema.prisma` (FR-008, FR-012, FR-016)
- [x] T010 [P] Define wallet operation commands, stored HTTP outcome types, response types, and request identity types in `src/wallet/wallet.types.ts` (FR-004..009)
- [x] T011 [P] Define stable domain errors and codes without framework dependencies in `src/wallet/wallet.errors.ts` (FR-011, FR-017, FR-021..024)
- [x] T012 Write failing unit tests for two-decimal money validation, maximum range, fixed serialization, canonical semantic payloads, and SHA-256 request identity in `tests/wallet.unit.test.ts` (FR-004, FR-010)
- [x] T013 Implement money conversion/serialization and canonical request identity helpers in `src/wallet/wallet.money.ts` and `src/wallet/idempotency.ts` (FR-004, FR-010)
- [x] T014 Write failing service integration tests for claim-before-wallet-write, exact success/error storage, exact replay, changed-payload conflict, and rollback on infrastructure failure in `tests/wallet.idempotency.test.ts` (FR-003..008, FR-024)
- [x] T015 Implement the short `READ COMMITTED` idempotent transaction executor, typed `P2002` winner replay, and transient outcome lookup in `src/wallet/wallet.service.ts` (FR-003, FR-004, FR-005, FR-006, FR-007, FR-008, FR-024)

**Checkpoint**: Database constraints reject invalid durable states; one canonical request owns one stored result; no financial endpoint is implemented by controller logic.

---

## Phase 3: User Story 1 - Move Funds Safely (Priority: P1) 🎯 MVP

**Goal**: Deposit, withdraw, and bet update one wallet and append one ledger entry atomically.

**Independent Test**: Start with a known wallet, execute each operation, and assert exact response,
balance, transaction, metadata, insufficient-funds behavior, and reconciliation.

### Tests for User Story 1 (write first)

- [x] T016 [P] [US1] Write failing HTTP contract tests for deposit, withdrawal, and bet success bodies/statuses in `tests/wallet.contract.test.ts` (US1/AC1..3, FR-001, FR-008..010, FR-014)
- [x] T017 [P] [US1] Write failing integration tests for exact-balance debit, one-cent-short rejection, ledger/balance atomic rollback, and reconciliation in `tests/wallet.integration.test.ts` (US1/AC4..5, FR-011..013, SC-005..006)

### Implementation for User Story 1

- [x] T018 [US1] Implement atomic decimal deposit plus ledger/result finalization in `src/wallet/wallet.service.ts` (US1/AC1, FR-008, FR-009, FR-010)
- [x] T019 [US1] Implement conditional `UPDATE ... WHERE balance >= amount RETURNING` withdrawal and deterministic insufficient-funds result in `src/wallet/wallet.service.ts` (US1/AC2, AC4, FR-011..013)
- [x] T020 [US1] Implement bet as the same conditional debit with immutable `gameId` metadata in `src/wallet/wallet.service.ts` (US1/AC3..4, FR-014)
- [x] T021 [US1] Inject `WalletService`, replace only deposit/withdraw/bet stubs with delegation, and export the provider in `src/wallet/wallet.controller.ts` and `src/wallet/wallet.module.ts` (FR-001)
- [x] T022 [US1] Make US1 contract/integration tests pass and retain a shared exact ledger reconciliation assertion in `tests/wallet.integration.test.ts` (SC-001, SC-005..006)

**Checkpoint**: Deposit, withdrawal, and bet pass sequential correctness, insufficient-balance, atomicity, and reconciliation tests.

---

## Phase 4: User Story 2 - Retry and Race Without Duplicate Effects (Priority: P1)

**Goal**: Multiple API instances and retries converge on a correct one-at-a-time financial result.

**Independent Test**: Route overlapping HTTP requests through two Nest applications sharing one
database and assert exact status multisets, final balance, ledger count, and replay bodies.

### Tests for User Story 2 (write first)

- [x] T023 [US2] Write failing sequential and concurrent same-key replay plus changed-payload conflict tests in `tests/wallet.idempotency.test.ts` (US2/AC1..2, FR-005..007, SC-003)
- [x] T024 [US2] Write failing two-instance overspend, twenty-debit boundary, credit burst, and different-wallet tests using the barrier in `tests/wallet.concurrency.test.ts` (US2/AC3..4, FR-012..013, FR-026, SC-002)
- [x] T025 [US2] Add failing injected transaction-timeout/ambiguous-outcome tests that retry the same key and observe either stored completion or stable transient failure in `tests/wallet.idempotency.test.ts` (US2/AC5, FR-024)

### Implementation for User Story 2

- [x] T026 [US2] Finalize typed unique-claim race handling so concurrent identical requests replay and changed identities return conflict in `src/wallet/wallet.service.ts` (FR-005..007)
- [x] T027 [US2] Add bounded transaction configuration and completion-record lookup for ambiguous Prisma failures without retrying domain errors in `src/wallet/wallet.service.ts` (FR-024)
- [x] T028 [US2] Make all concurrency scenarios pass on two independent app/Prisma pools without a process-local production mutex in `tests/wallet.concurrency.test.ts` (FR-013, FR-026, SC-002..003)
- [x] T029 [US2] Repeat the twenty-debit scenario on ten isolated wallets and fail on any transport rejection, unexpected 5xx, negative balance, duplicate effect, or reconciliation mismatch in `tests/wallet.concurrency.test.ts` (SC-002, SC-006)

**Checkpoint**: Unique-key debits cannot overspend, same-key requests create one effect, different wallets remain independent, and all ledger projections reconcile.

---

## Phase 5: User Story 3 - Settle a Bet Once (Priority: P1)

**Goal**: Credit one valid same-wallet bet at most once, including under concurrent settlement.

**Independent Test**: Create one bet, settle it, then attempt invalid, repeated, and simultaneous wins
while asserting exact balance/reference/count outcomes.

### Tests for User Story 3 (write first)

- [x] T030 [P] [US3] Write failing win contract tests for success, `BET_NOT_FOUND`, and `BET_ALREADY_SETTLED` envelopes in `tests/wallet.contract.test.ts` (US3/AC1..3, FR-015..017)
- [x] T031 [US3] Write failing integration tests for unknown/non-bet/wrong-player/wrong-currency references and exact one-win credit in `tests/wallet.integration.test.ts` (US3/AC1..3, FR-015..017)
- [x] T032 [US3] Write a failing two-instance twenty-request settlement race with different keys in `tests/wallet.concurrency.test.ts` (US3/AC4, FR-016, SC-004)

### Implementation for User Story 3

- [x] T033 [US3] Implement referenced-bet lock, scope/type validation, existing-win check, atomic credit, and referenced ledger insert in `src/wallet/wallet.service.ts` (FR-015..017)
- [x] T034 [US3] Replace the win controller stub with thin service delegation in `src/wallet/wallet.controller.ts` (FR-001, FR-015)
- [x] T035 [US3] Map the partial-unique backstop race to the documented already-settled result without leaking Prisma details in `src/wallet/wallet.service.ts` (FR-016..017)
- [x] T036 [US3] Make the sequential and concurrent settlement suites pass with one credit, one win row, and exact reconciliation in `tests/wallet.concurrency.test.ts` (SC-004, SC-006)

**Checkpoint**: Every bet is settled at most once; wrong-scope references have no effect; concurrent losers receive the domain error.

---

## Phase 6: User Story 4 - Review Transaction History (Priority: P2)

**Goal**: Return deterministic player/currency transaction pages and accurate metadata.

**Independent Test**: Seed tied timestamps and more than one page, then assert filters, order,
non-overlap, defaults, limits, empty pages, and totals.

### Tests for User Story 4 (write first)

- [x] T037 [US4] Write failing history contract/integration tests for defaults, limit bounds, player/wallet errors, currency isolation, tied ordering, out-of-range pages, and pagination totals in `tests/wallet.history.test.ts` (US4/AC1..5, FR-018..021, SC-007)

### Implementation for User Story 4

- [x] T038 [US4] Implement player-then-wallet resolution and count/page read transaction ordered by `createdAt DESC, id DESC` in `src/wallet/wallet.service.ts` (FR-018, FR-019, FR-020, FR-021)
- [x] T039 [US4] Replace the history stub with thin service delegation and string/date response mapping in `src/wallet/wallet.controller.ts` (FR-001, FR-018..020)
- [x] T040 [US4] Make all history tests pass, including zero-total `totalPages: 0` and page/limit defaults in `tests/wallet.history.test.ts` (SC-001, SC-007)

**Checkpoint**: History is stable and isolated by player/currency with correct metadata for every boundary.

---

## Phase 7: User Story 5 - Consistent Protected API Responses (Priority: P2)

**Goal**: Complete authentication, validation, header, error-envelope, and serialization contracts.

**Independent Test**: Exercise every route with valid/invalid authentication, headers, bodies,
queries, and domain failures and compare the whole status/body contract.

### Tests for User Story 5 (write first)

- [x] T041 [US5] Expand failing contract tests for API-key coverage, public health, missing/blank/oversized idempotency keys, and every standardized error envelope in `tests/wallet.contract.test.ts` (US5/AC1..4, FR-002..003, FR-022..023)
- [x] T042 [P] [US5] Add failing DTO tests for zero/negative/non-number/non-finite/over-precision/overflow amount, empty currency, game ID, bet ID, and query limits in `tests/wallet.unit.test.ts` (FR-010, FR-018, FR-023)
- [x] T043 [US5] Write failing exception-filter tests for domain, known Prisma constraint, transient, and unexpected error redaction in `tests/wallet.unit.test.ts` (FR-022..024)

### Implementation for User Story 5

- [x] T044 [US5] Add reusable exact money decorators and apply complete validation to all wallet DTOs in `src/wallet/dto/deposit.dto.ts`, `withdraw.dto.ts`, `bet.dto.ts`, and `win.dto.ts` (FR-010, FR-023)
- [x] T045 [US5] Add non-empty/255-character idempotency header validation in `src/wallet/dto/idempotency-key.pipe.ts` and apply it to every mutation in `src/wallet/wallet.controller.ts` (FR-003, FR-023)
- [x] T046 [US5] Implement the domain/Prisma-to-HTTP envelope filter with secret-safe fallback in `src/wallet/wallet-exception.filter.ts` (FR-022..024)
- [x] T047 [US5] Register the filter and service providers without weakening the existing API-key guard or global validation pipe in `src/wallet/wallet.module.ts` and `src/app.module.ts` (FR-002, FR-022)
- [x] T048 [US5] Remove obsolete wallet-stub assertions and make the complete OpenAPI contract matrix pass in `tests/health.test.ts` and `tests/wallet.contract.test.ts` (SC-001)

**Checkpoint**: All five endpoints conform to the documented success/error contract; no secrets or database details leak.

---

## Phase 8: Core Acceptance Gate and Documentation

**Purpose**: Prove all pass/fail requirements together before bonus selection.

- [x] T049 Run a clean test-database migration and validate all manual scenarios from `specs/001-player-wallet-service/quickstart.md`, updating only inaccurate guide expectations in that file (SC-008)
- [x] T050 Run `npm run build`, unit tests, single-worker integration tests, and the ten-repeat two-instance concurrency suite; resolve every core failure without reducing assertions in `package.json` and `tests/` (FR-025..026, SC-002..008)
- [x] T051 Add concise implementation-specific setup, test database safety, API examples, and core design summary to `README.md` after behavior exists (SC-008)
- [x] T052 Reconcile every completed wallet fixture from its documented opening balance and durable transaction deltas, then record final core acceptance results in `README.md` (SC-006, SC-009)

**Core Acceptance Gate**:

- All five required endpoints pass.
- All deterministic errors and exact response shapes pass.
- Same-key replay and changed-payload conflict pass sequentially and concurrently.
- Balance never becomes negative and ledger/balance reconciliation is exact.
- Two application instances pass all overspend and one-win races ten times.
- Build/tests close resources normally and pass with Redis stopped.

---

## Phase 9: User Story 6 - Optional Bonuses (Priority: P3)

**Purpose**: Add one independently valuable enhancement at a time after the Core Acceptance Gate.

### Bonus A - Compensating rollback

- [x] T053 [US6] Write failing rollback contract/integration/concurrency tests for ownership, supported types, already reversed, dependent win, insufficient credit reversal, idempotency, and original immutability in `tests/wallet.rollback.test.ts` (US6/AC1, FR-027)
- [x] T054 [US6] Add the completed-rollback partial unique index in `prisma/migrations/20260715190000_rollback_invariant/migration.sql` (FR-027)
- [x] T055 [US6] Implement original-transaction lock, reversibility checks, opposite conditional balance delta, compensating ledger, and stored result in `src/wallet/wallet.service.ts` (FR-027)
- [x] T056 [US6] Replace the rollback stub with thin service delegation and make rollback tests pass in `src/wallet/wallet.controller.ts` (FR-027)

### Bonus B - Design document

- [x] T057 [P] [US6] Write the accepted invariants, decisions, failure handling, observability, limitations, and 10x/100x evolution in `DESIGN.md` (US6/AC4, FR-030)

### Bonus C - Rate limiting

- [x] T058 [US6] Write failing per-player/IP threshold, window reset, completed-replay exemption, independent-player, and Redis-outage tests in `tests/wallet.rate-limit.test.ts` (US6/AC3, FR-029)
- [x] T059 [US6] Implement Redis atomic counters behind `WalletRequestLimiter` after completed-replay lookup with `429`, `Retry-After`, and fail-open degradation in `src/wallet/infrastructure/redis/redis-wallet-request-limiter.ts` (FR-029)
- [x] T060 [US6] Bind the request-limit port to its Redis adapter without changing core correctness when Redis is unavailable in `src/wallet/wallet.module.ts` (FR-029)

### Bonus D - Redis balance cache

- [x] T061 [US6] Define the optional balance-read endpoint and failing hit/miss/invalidation/stale/outage tests in `tests/wallet.cache.test.ts` and `specs/001-player-wallet-service/contracts/openapi.yaml` (US6/AC2, FR-028)
- [x] T062 [US6] Implement cache-aside DB fallback, short TTL, fixed-string value, and after-commit invalidation behind `WalletBalanceCache` in `src/wallet/infrastructure/redis/redis-wallet-balance-cache.ts` (FR-028)
- [x] T063 [US6] Add the optional balance-read delegation while ensuring writes never authorize from cache in `src/wallet/wallet.controller.ts` and `src/wallet/wallet.service.ts` (FR-028)
- [x] T064 [US6] Prove all core tests pass with Redis stopped and all selected bonus tests pass with Redis running in `tests/wallet.cache.test.ts` (SC-009)

**Bonus Checkpoint**: Each selected bonus passes independently and the unchanged Core Acceptance Gate remains green.

---

## Dependencies and Execution Order

### Phase dependencies

```mermaid
flowchart TD
  P1[Phase 1: Test infrastructure] --> P2[Phase 2: Persistence/idempotency]
  P2 --> U1[US1: Core money movement]
  U1 --> U2[US2: Distributed retries/races]
  U1 --> U3[US3: Win settlement]
  U1 --> U4[US4: History]
  U2 --> U5[US5: Contract completion]
  U3 --> U5
  U4 --> U5
  U5 --> G[Phase 8: Core Gate]
  G --> B[Phase 9: Optional bonuses]
```

- Phase 1 precedes every real-database test.
- Phase 2 blocks all wallet stories because every write must start safe.
- US1 provides shared mutation primitives. After US1, US2/US3/US4 can progress on separate test files,
  but edits to `wallet.service.ts` remain serialized.
- US5 closes shared HTTP concerns after endpoint behavior exists.
- Phase 8 blocks every bonus.

### Within each story

- Tests are written and observed failing before production changes.
- Schema/constraints precede code that relies on them.
- Service behavior precedes controller delegation.
- Concurrency validation uses independent transactions/connections, never one Prisma transaction.
- A checkpoint must pass before dependent work begins.

### Parallel opportunities

- T003 and T004 can run in parallel after T001/T002.
- T010, T011, and T012 touch separate files and can run in parallel after the schema shape is known.
- T016 and T017 can run in parallel before US1 implementation.
- US2 concurrency tests, US3 contract tests, and US4 history tests use different files after US1.
- T030 and T031 can run in parallel; T041 and T042 can run in parallel.
- Bonus design documentation T057 can run alongside a separately selected bonus after the core gate.

## Implementation Strategy

### MVP first

1. Complete Phases 1 and 2.
2. Complete US1 and stop to validate deposit/withdraw/bet as one safe vertical slice.
3. Complete US2 because concurrency/idempotency are pass/fail, not polish.
4. Complete US3, US4, and US5.
5. Pass Phase 8 and submit core if time is exhausted.

### Incremental delivery

- Every mutation slice includes idempotency, ledger atomicity, and deterministic errors from its first
  green implementation.
- No temporary read-then-write balance code is permitted even as an intermediate commit.
- Bonus work is optional; an incomplete bonus must not be wired into the core path.

## Task Summary

- Total tasks: 67
- Core tasks: 52
- Optional bonus tasks: 12
- Convergence tasks: 3
- Completed tasks: 67
- User-story tasks: US1 7, US2 7, US3 7, US4 4, US5 8, US6 12
- Shared setup/foundation/core-gate tasks: 19
- Suggested submission minimum: Phases 1–8 only

## Notes

- `[P]` means different files and no incomplete dependency; it does not authorize simultaneous edits
  to shared files.
- Task paths containing `<timestamp>` are resolved to the generated Prisma migration directory during
  implementation and must be recorded in the completed task note.
- Do not mark a task complete until its associated test/checkpoint passes.
- After implementation, run `$speckit-converge`; append and execute any remaining work, then converge
  again until no gaps remain.

---

## Phase 10: Convergence

- [x] T065 Make stored-balance-versus-opening-plus-durable-deltas reconciliation an asserted teardown invariant for every wallet mutation, idempotency, and concurrency fixture while retaining explicit scenario totals per SC-006 (partial)
- [x] T066 Add tested structured operation, outcome, duration, transaction, and retry-classification logging at the idempotent transaction boundary without exposing API keys, raw idempotency keys, or request/response bodies per plan: Observability and Security (partial)

## Phase 11: Convergence

- [x] T067 Confirm `TransactionSummary` contains one `required` mapping key and validate the OpenAPI contract per T061 / FR-028 (partial)
