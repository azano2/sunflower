# Feature Specification: Wallet Architecture Boundaries

**Feature Directory**: `003-wallet-architecture-boundaries`
**Created**: 2026-07-15
**Status**: Ready
**Input**: Separate wallet use-case orchestration from persistence details while preserving every documented behavior and correctness guarantee.

## Clarifications

### Session 2026-07-15

- Q: May existing tests be rewritten to fit the new architecture? → A: No; preserve existing test files and add only focused new coverage.
- Q: Does the refactor permit API, schema, or financial-rule changes? → A: No; it is behavior-preserving.
- Q: How much architecture is appropriate? → A: Add one wallet-specific persistence boundary; no generic repository, CQRS, microservices, or speculative layers.

## User Scenarios & Testing

### User Story 1 - Understand Wallet Use Cases Without Database Details (Priority: P1)

As a maintainer, I can read wallet use cases without tracing query syntax, database record shapes, or vendor-specific errors.

**Why this priority**: The service currently mixes business orchestration with persistence mechanics, increasing the risk of unsafe changes.

**Independent Test**: Application behavior can be unit-tested with a wallet persistence substitute and no database connection.

**Acceptance Scenarios**:

1. **Given** a wallet use case, **When** a maintainer follows its flow, **Then** persistence calls use wallet-domain names and contain no query syntax.
2. **Given** a persistence implementation change, **When** it is made, **Then** the controller and use-case contract remain unchanged.
3. **Given** all existing clients and tests, **When** the refactor is complete, **Then** every status, response body, state transition, and concurrency result is unchanged.

### User Story 2 - Diagnose and Recover from Failures at the Correct Boundary (Priority: P2)

As an operator and maintainer, I can distinguish expected wallet rejection, recoverable persistence races, and unexpected infrastructure failure without leaking internal details.

**Why this priority**: Financial error handling must recover only where safe and must not conceal unexpected failures.

**Independent Test**: Known persistence conflicts translate to documented wallet outcomes while unknown failures retain identity and propagate to centralized error handling.

**Acceptance Scenarios**:

1. **Given** an expected persistence conflict, **When** it occurs, **Then** it is translated once at the persistence boundary into documented wallet behavior.
2. **Given** an unknown failure, **When** it occurs, **Then** it propagates without being replaced, swallowed, or logged repeatedly.
3. **Given** an HTTP failure, **When** it reaches the transport boundary, **Then** clients receive the existing safe error envelope without database details or secrets.

### User Story 3 - Prevent Future Boundary Regression (Priority: P3)

As a reviewer, I receive automated feedback if application or transport code starts depending directly on persistence technology.

**Why this priority**: A boundary that is documented but unenforced will erode over time.

**Independent Test**: A lightweight automated rule fails for forbidden imports and passes for the intended dependency direction.

**Acceptance Scenarios**:

1. **Given** controller or application code, **When** its imports are checked, **Then** concrete wallet infrastructure and database-client imports are rejected.
2. **Given** infrastructure adapters, **When** their imports are checked, **Then** they may depend on application-owned persistence contracts.

### Edge Cases

- Concurrent debits, wins, rollbacks, and duplicate idempotency keys retain their current database-backed guarantees.
- A recognized uniqueness conflict for completed win settlement is not confused with an unrelated uniqueness failure.
- An ambiguous transaction failure still attempts durable outcome recovery before returning a retryable error.
- Cache invalidation occurs only after successful committed mutations and remains best-effort.
- Unknown thrown values are never exposed in an HTTP response.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST preserve every README endpoint, status code, response envelope, validation rule, authentication rule, and error code.
- **FR-002**: The system MUST preserve atomic wallet mutation, immutable ledger insertion, idempotency completion, and stored response in one database transaction.
- **FR-003**: The system MUST preserve non-negative balance, settlement uniqueness, rollback, lock ordering, timeout, and multi-instance concurrency behavior.
- **FR-004**: Wallet use-case orchestration MUST depend on a wallet-specific persistence contract rather than database-client APIs, query syntax, or database record types.
- **FR-005**: Persistence operations MUST use intention-revealing wallet terminology and MUST NOT expose generic CRUD as the application contract.
- **FR-006**: Raw queries and database-specific conflict recognition MUST be contained within persistence infrastructure and remain safely parameterized.
- **FR-007**: Expected infrastructure failures MUST be translated only at the boundary that understands them; unknown failures MUST propagate unchanged.
- **FR-008**: HTTP error mapping MUST remain centralized and MUST exclude SQL, database metadata, credentials, API keys, raw idempotency keys, and internal exception messages.
- **FR-009**: Existing automated test files MUST remain byte-for-byte unchanged; new tests MUST cover only the introduced boundary and failure semantics.
- **FR-010**: Automated boundary enforcement MUST prevent controller and application code from importing database-client or concrete infrastructure modules.
- **FR-011**: Dependency construction MUST remain owned by the framework container through explicit feature-module provider registration.
- **FR-012**: The implementation MUST avoid speculative layers and new runtime dependencies.

## Success Criteria

### Measurable Outcomes

- **SC-001**: All 119 baseline tests pass with identical existing test-file hashes.
- **SC-002**: Build, formatting, lint, unit, integration, concurrency, bonus, Redis-off, and complete test commands pass.
- **SC-003**: Zero database-client, generated persistence-model, raw-query, or concrete infrastructure imports remain in the wallet controller or use-case service.
- **SC-004**: Known persistence conflict and unknown failure paths each have focused automated coverage.
- **SC-005**: A maintainer can unit-test wallet use-case decisions without a database or framework test module.

## Assumptions

- PostgreSQL remains the financial source of truth and Redis remains optional derived infrastructure.
- The current schema, migrations, DTOs, routes, and external contracts are authoritative and unchanged.
- `MoneyAmount` remains the only additional domain value object required by demonstrated invariants.
- Existing tests are characterization evidence; additions use separate files.

## Non-Goals

- Replacing Prisma or PostgreSQL.
- Introducing CQRS, command buses, domain events, microservices, generic base repositories, or a universal unit-of-work abstraction.
- Changing wallet rules, observability semantics, deployment topology, API contracts, or persistence schema.
