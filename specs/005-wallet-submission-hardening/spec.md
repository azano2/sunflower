# Feature Specification: Wallet Submission Hardening

**Feature Branch**: `005-wallet-submission-hardening`

**Created**: 2026-07-16

**Status**: Complete

**Input**: User description: "Plan the remaining work required for a 100/100 senior-engineer wallet assignment submission."

## User Scenarios & Testing

### User Story 1 - Preserve Exact Wallet Value (Priority: P1)

As a player, I need every accepted amount to produce the exact requested wallet effect so that no
value is silently rounded or changed at the request boundary.

**Why this priority**: Exact monetary behavior is part of the assignment's pass/fail correctness
requirement and has higher priority than architecture or bonus polish.

**Independent Test**: Submit valid boundary amounts and unsafe numeric amounts, then verify that each
accepted amount is represented exactly and each amount that cannot be represented exactly is rejected
before any wallet or ledger effect.

**Acceptance Scenarios**:

1. **Given** an amount that is positive, has at most two fractional digits, and is exactly supported,
   **when** any wallet command is submitted, **then** the balance and ledger change by that exact amount.
2. **Given** an amount whose cents cannot be preserved exactly, **when** a wallet command is
   submitted, **then** it is rejected with the standard validation envelope and creates no durable
   wallet, ledger, or idempotency effect.
3. **Given** an accepted amount, **when** the same idempotency key and request are replayed, **then**
   the original fixed-scale response is returned without another effect.

---

### User Story 2 - Observe a Coherent Balance (Priority: P2)

As a player, after a successful wallet command returns, I need a newly started balance read to avoid
returning a balance from before that command.

**Why this priority**: The balance endpoint is a bonus, but serving a stale value after confirmed
money movement weakens trust in an otherwise correct service.

**Independent Test**: Place an older balance in Redis, commit a wallet command, and verify that every
new balance read returns PostgreSQL's authoritative value whether Redis is available or unavailable.

**Acceptance Scenarios**:

1. **Given** Redis contains an older balance, **when** a balance is requested after a command commits,
   **then** the response ignores that derived value and returns PostgreSQL's authoritative balance.
2. **Given** cached balance infrastructure is unavailable, **when** a balance is requested, **then**
   the authoritative current balance is returned without weakening command correctness.
3. **Given** any successful command, **when** a balance read starts after its response, **then** the
   read returns that command's balance or a later committed balance.

---

### User Story 3 - Match the Published Contract (Priority: P3)

As an API consumer, I need request validation, status codes, response bodies, messages, and headers to
match the published assignment contract so that integration behavior is predictable.

**Why this priority**: Contract mismatches are easy for an evaluator to detect and reduce correctness
scores even when the accounting core is sound.

**Independent Test**: Exercise every documented success and error example and compare its observable
status, headers, shape, and message with the published contract.

**Acceptance Scenarios**:

1. **Given** an insufficient withdrawal balance, **when** the withdrawal is rejected, **then** the
   response matches the documented withdrawal error exactly.
2. **Given** a rate-limited command, **when** it is rejected, **then** the standard error body and
   retry metadata are returned.
3. **Given** malformed input or a missing required header, **when** the request is rejected, **then**
   no internal details appear and the documented error envelope is used.

---

### User Story 4 - Review and Run the Submission Quickly (Priority: P4)

As a technical evaluator, I need one concise entry point that explains setup, guarantees, trade-offs,
and verification so that I can assess the solution without reconstructing its development history.

**Why this priority**: Clear presentation demonstrates senior judgment and prevents correct work from
being obscured by stale or excessive internal artifacts.

**Independent Test**: Starting from a clean checkout and only the primary submission guide, set up the
service, run all gates, locate the core command flow, and verify the stated results.

**Acceptance Scenarios**:

1. **Given** a clean checkout, **when** an evaluator follows the primary setup guide, **then** all
   required configuration, migration, seed, start, and test steps succeed without undocumented files.
2. **Given** the submitted documentation, **when** an evaluator looks for implemented scope and
   design decisions, **then** there is one current summary and no contradictory recorded test counts.
3. **Given** a reviewer traces a command, **when** they inspect the documented ownership map, **then**
   validation, financial policy, atomic processing, and persistence each have one clear owner.

### Edge Cases

- The largest accepted amount whose cents remain exact, and the first rejected amount above it.
- Numeric input that arrives already rounded by JSON parsing.
- Exact-balance debit, one-cent-short debit, zero, negative, non-finite, and over-precision input.
- Stale Redis balance data left by a previous application version.
- Concurrent balance reads overlapping multiple committed commands.
- Redis failure during an authoritative balance read or rate-limit check.
- Exact idempotent replay and changed-payload reuse at the new amount boundary.
- Fresh-checkout setup with no ignored local environment file.

## Scope Boundaries

- **In scope**: Exact accepted amounts; rejection of unsafe numeric amounts; coherent bonus balance
  reads; exact documented HTTP behavior; a leaner command ownership path where safe; current and
  concise submission documentation; regression coverage for all changed behavior.
- **Out of scope**: New wallet operations, real-money custody, changing the database's fixed scale,
  changing the concurrency or idempotency authority, new distributed infrastructure, queues,
  microservices, event sourcing, or performance claims not required by the assignment.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST accept only positive wallet amounts whose complete cent value can be
  preserved exactly from request validation through durable effect.
- **FR-002**: The system MUST reject unsafe, non-finite, zero, negative, over-precision, and
  out-of-range amounts before creating a wallet, ledger, or idempotency effect.
- **FR-003**: Every accepted amount MUST retain fixed two-decimal response serialization and exact
  idempotent replay behavior.
- **FR-004**: A balance read started after a successful command response MUST NOT return a balance
  older than that command.
- **FR-005**: An older in-flight balance read MUST NOT repopulate a stale value that is served after a
  newer command completes.
- **FR-006**: Optional Redis failures MUST NOT prevent authoritative balance reads or change
  financial command correctness.
- **FR-007**: Every required endpoint MUST match the published success and error contract, including
  status, body shape, documented messages, and required headers.
- **FR-008**: The existing atomic wallet effect, immutable ledger insertion, concurrency guarantees,
  settlement uniqueness, rollback guarantees, and durable idempotency behavior MUST remain unchanged.
- **FR-009**: The production command path MUST assign one clear owner to transport mapping, financial
  policy, atomic processing, and persistence, without test-only production APIs or unnecessary
  pass-through ownership.
- **FR-010**: A clean-checkout guide MUST contain every prerequisite and command needed to configure,
  migrate, seed, run, and verify the submission.
- **FR-011**: Submission documentation MUST describe only the current implementation and MUST NOT
  contain contradictory verification counts, obsolete class names, or internal refactor evidence.
- **FR-012**: All core financial behavior tests MUST remain present and passing; obsolete cache-only
  tests MAY be replaced by stronger authoritative-balance consistency tests, and every changed
  behavior MUST be introduced test-first with focused regression coverage.

### Key Entities

- **Money amount**: A positive two-decimal wallet value whose cents must remain exact.
- **Wallet command**: A validated deposit, withdrawal, bet, win, or rollback request with durable
  idempotency identity.
- **Balance observation**: An authoritative PostgreSQL balance value returned without a derived cache.
- **Public contract**: The documented request, response, error, and header behavior evaluated by API
  consumers.
- **Submission guide**: The single current entry point for setup, verification, scope, and design.

## Success Criteria

### Measurable Outcomes

- **SC-001**: 100% of accepted amount cases preserve the exact requested cents in balance, ledger,
  response, and replay; 100% of unsafe cases create zero durable effects.
- **SC-002**: In 100 repeated reads after command completion, no response returns a pre-command balance,
  including when Redis contains an older value or is unavailable.
- **SC-003**: 100% of documented endpoint examples match automated contract assertions for status,
  headers, body shape, and message.
- **SC-004**: All established verification suites pass with no skipped tests or weakened financial
  assertions.
- **SC-005**: A reviewer can complete clean-checkout setup and all documented verification commands
  using only the primary submission guide.
- **SC-006**: The primary submission documentation has zero obsolete source names, contradictory test
  totals, or required setup steps located only in secondary files.
- **SC-007**: The final production command flow has no method used solely by tests and can be explained
  through one concise ownership diagram.

## Assumptions

- The README's numeric request shape remains the public contract; therefore amounts that cannot be
  represented safely as JSON numbers are rejected rather than silently changed.
- PostgreSQL remains the financial authority and the current atomic conditional-debit strategy is
  retained.
- The balance endpoint, rollback, and rate limiting remain bonus features; the incoherent Redis balance
  cache is removed rather than retained as misleading extra scope.
- Historical Spec Kit artifacts may remain available during development, but the evaluator-facing
  submission should expose only concise, current documentation.
- No new runtime dependency is required.
