# Feature Specification: Simplify Wallet Service

**Feature Directory**: `004-simplify-wallet-service`

**Created**: 2026-07-16

**Status**: Ready

**Input**: Refactor the current wallet service for readability without changing any behavior,
financial constraint, ACID transaction boundary, idempotency guarantee, or safety property. Do not
introduce Temporal for this request.

## User Scenarios & Testing

### User Story 1 - Follow a Wallet Mutation as One Story (Priority: P1)

As a maintainer, I can read each wallet mutation from its entry point through wallet resolution,
financial effect, ledger result, and post-success handling without decoding layers of similarly
named callbacks.

**Why this priority**: The current code is correct but difficult to change safely because its
control flow is fragmented across generic helpers.

**Independent Test**: Review deposit, withdrawal, bet, win, and rollback flows and confirm that each
has an intention-revealing orchestration path while the existing automated behavior suite remains
unchanged and passes.

**Acceptance Scenarios**:

1. **Given** a maintainer starts at any public mutation operation, **When** they follow the code,
   **Then** the ordered business stages and exceptional path are named in domain language.
2. **Given** the readability refactor is complete, **When** every existing contract, integration,
   concurrency, rollback, idempotency, cache, rate-limit, and persistence test runs, **Then** all
   results remain unchanged.
3. **Given** a mutation succeeds or fails, **When** its stored state and returned outcome are
   inspected, **Then** they are identical to the pre-refactor behavior.

---

### User Story 2 - Locate Each Responsibility Quickly (Priority: P2)

As a maintainer, I can distinguish wallet queries, mutation orchestration, financial rules,
idempotent execution, and derived-cache handling by their names and boundaries.

**Why this priority**: Clear ownership reduces the chance that a readability change accidentally
modifies a financial or failure-handling rule.

**Independent Test**: A focused structure review can identify one authoritative location for each
responsibility and finds no test-only operation on the public wallet use-case surface.

**Acceptance Scenarios**:

1. **Given** a wallet responsibility, **When** a maintainer searches for it, **Then** there is one
   clearly named production location that owns it.
2. **Given** transaction and idempotency execution, **When** the service structure is reviewed,
   **Then** those safety boundaries remain explicit and are not duplicated across operations.
3. **Given** infrastructure-focused tests, **When** they exercise idempotent transaction execution,
   **Then** they target the component that owns that behavior rather than a public pass-through on
   the wallet use-case service.

---

### User Story 3 - Prove the Refactor Is Behavior-Preserving (Priority: P3)

As a reviewer, I can verify that the change is structural only and that every financial invariant,
public contract, and failure behavior remains intact.

**Why this priority**: Readability is valuable only when it does not weaken wallet correctness.

**Independent Test**: Compare the pre-refactor baseline with the final build, lint, unit,
integration, concurrency, bonus, Redis-independent, and open-handle diagnostic results.

**Acceptance Scenarios**:

1. **Given** the same valid or invalid request before and after refactoring, **When** it is executed,
   **Then** it produces the same status, response body, durable state, cache effect, rate-limit
   effect, and operational classification.
2. **Given** simultaneous independent wallet requests, **When** they race after the refactor,
   **Then** successful operation counts, final balances, ledger counts, replay results, win
   uniqueness, and rollback uniqueness match the established baseline.
3. **Given** an unexpected dependency failure, **When** it occurs after refactoring, **Then** it is
   propagated, translated, retried, or recovered exactly as before.

### Edge Cases

- An exact duplicate request must replay the previously stored outcome without another wallet
  effect or additional rate-limit consumption.
- Reuse of an idempotency key for different request content must remain a conflict.
- Concurrent first-use requests for the same idempotency key must converge as they do today.
- A transaction failure with an ambiguous commit result must retain the current durable-outcome
  recovery behavior.
- A debit racing another debit must never overspend or produce a negative balance.
- Competing wins for one bet and competing rollbacks for one original transaction must retain their
  single-success guarantees.
- A deterministic insufficient-balance rejection must remain replayable even if funds arrive later.
- Failed mutations must not invalidate the balance cache; successful mutations must retain current
  post-commit invalidation behavior.
- Optional Redis failures must not become financial correctness failures, while unexpected test
  substitute failures must retain their current propagation behavior.
- Player-not-found, wallet-not-found, invalid reference, and ownership checks must preserve their
  current precedence and outcomes.

## Scope Boundaries

- **In scope**: Behavior-preserving simplification of the wallet service and directly related tests
  or dependency registration needed to expose clear production ownership.
- **Out of scope**: Public API changes; response or error changes; schema or migration changes;
  financial-rule changes; transaction, lock, retry, timeout, cache, rate-limit, logging, or
  idempotency semantic changes; new runtime dependencies; Temporal; queues; distributed workflows;
  microservices; CQRS; or speculative abstractions.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST preserve every existing public wallet endpoint, request requirement,
  status, response body, header, and error precedence.
- **FR-002**: Every successful mutation MUST continue to commit its idempotency claim, wallet
  balance effect, immutable ledger entry, settlement link when applicable, and stored replay outcome
  atomically.
- **FR-003**: Every failed or interrupted mutation MUST retain the current rollback, retry,
  propagation, conflict, and ambiguous-outcome behavior.
- **FR-004**: Exact idempotent duplicates MUST replay the original outcome without repeating the
  financial effect; changed requests using the same key MUST remain conflicts.
- **FR-005**: Concurrent debits MUST continue to prevent negative balances, and concurrent wins and
  rollbacks MUST retain their current uniqueness guarantees.
- **FR-006**: Balance cache reads, writes, fallbacks, and post-mutation invalidation MUST remain
  behaviorally unchanged.
- **FR-007**: Rate-limit ordering, counting, failure degradation, and response behavior MUST remain
  unchanged.
- **FR-008**: Logging classification, safe metadata, and unexpected-error handling MUST remain
  unchanged.
- **FR-009**: Public wallet operations MUST expose an intention-revealing use-case flow with no
  test-only transaction-execution pass-through.
- **FR-010**: Shared orchestration MUST use names that distinguish preparation, atomic execution,
  domain mutation, recovery, and post-commit work.
- **FR-011**: The refactor MUST retain the existing dependency direction: transport depends on
  wallet use cases, wallet use cases depend on application-owned ports, and infrastructure remains
  outside transport and domain policy.
- **FR-012**: The feature MUST add no runtime dependency and MUST NOT introduce Temporal or any
  distributed workflow component.
- **FR-013**: All established verification suites MUST pass after the refactor.

### Key Entities

- **Wallet command**: The validated intent for a deposit, withdrawal, bet, win, or rollback,
  including its existing idempotency and request identity information.
- **Wallet account**: The authoritative per-player, per-currency balance affected by mutations.
- **Ledger entry**: The immutable record of a successful financial effect.
- **Idempotency record**: The durable binding between one request identity and its exact outcome.
- **Wallet outcome**: The transport-independent success or domain-failure result returned by wallet
  use cases.

## Success Criteria

### Measurable Outcomes

- **SC-001**: 100% of tests that pass in the recorded baseline also pass after the refactor with the
  same assertions and without weakening any assertion.
- **SC-002**: Build, lint, formatting validation, unit, integration, concurrency, bonus,
  Redis-independent, and open-handle diagnostic gates complete successfully.
- **SC-003**: Each public wallet mutation has one identifiable orchestration path whose major stages
  are expressed with distinct domain-oriented names.
- **SC-004**: No public production method exists solely to let tests reach idempotency infrastructure.
- **SC-005**: The change adds zero database migrations, zero public contract changes, zero runtime
  dependencies, and zero Temporal components.
- **SC-006**: A reviewer can map every changed production responsibility to an existing behavior
  test or an explicit structural acceptance check.

## Assumptions

- The current implementation and passing test suite define authoritative behavior.
- Existing database constraints and transaction-scoped repository behavior remain unchanged.
- Readability improvement may reorganize production classes and update tests that directly target
  the reorganized ownership, but tests must not be deleted or weakened.
- Small duplication is acceptable when it makes an operation safer to understand than a generic
  callback abstraction.
- Temporal may be reconsidered only for a future genuinely long-running, multi-system process.
