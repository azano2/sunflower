# Feature Specification: Clean Wallet Code

**Feature Branch**: `002-clean-wallet-code`

**Created**: 2026-07-15

**Status**: Ready

**Input**: Improve clean code, naming, architecture, and logging without changing tests or behavior.

## User Scenarios & Testing

### User Story 1 - Understand Wallet Behavior Quickly (Priority: P1)

As a maintainer, I can locate wallet orchestration, response mapping, configuration, and
observability responsibilities without tracing unrelated details.

**Why this priority**: Faster, safer maintenance is the primary value of this refactor.

**Independent Test**: Review the production structure and run the unchanged automated suite.

**Acceptance Scenarios**:

1. **Given** the wallet production code, **When** a maintainer follows a request, **Then** each
   helper and component has one clear purpose and intention-revealing names.
2. **Given** the existing API contract, **When** the unchanged tests run, **Then** all observable
   behavior remains unchanged.

### User Story 2 - Diagnose Operations by Severity (Priority: P2)

As an operator, I can distinguish normal wallet activity, expected client rejection, degraded
infrastructure, and unexpected failure from log severity and safe structured metadata.

**Why this priority**: Useful severity reduces noise and makes incidents easier to diagnose.

**Independent Test**: Exercise representative success and failure records and inspect their level
and metadata without exposing request credentials or idempotency keys.

**Acceptance Scenarios**:

1. **Given** a successful or replayed operation, **When** it is recorded, **Then** it uses the
   normal informational level.
2. **Given** an expected 4xx rejection, **When** it is recorded, **Then** it uses warning level.
3. **Given** an unexpected or 5xx failure, **When** it is recorded, **Then** it uses error level.

### Edge Cases

- A retryable infrastructure failure must be visible at error level without logging secrets.
- Optional Redis failures must remain warnings because the service intentionally degrades safely.
- Refactoring must not change status codes, response bodies, database behavior, or cache semantics.

## Scope Boundaries

- **In scope**: production-only refactoring of wallet response construction, shared positive-integer
  configuration, meaningful naming, and structured log levels.
- **Out of scope**: any test-file modification; API, schema, migration, dependency, or business-rule
  changes; speculative architecture layers; new logging dependencies.

## Requirements

### Functional Requirements

- **FR-001**: The system MUST preserve all externally observable wallet behavior.
- **FR-002**: The implementation MUST keep HTTP transport, use-case orchestration, persistence,
  optional infrastructure, and response mapping responsibilities explicit and compact.
- **FR-003**: Repeated environment parsing MUST have one named, deterministic policy with existing
  fallback behavior preserved.
- **FR-004**: Operational events MUST use severity appropriate to outcome class.
- **FR-005**: Operational logs MUST remain structured and MUST exclude credentials and idempotency
  keys.
- **FR-006**: Existing test files MUST remain byte-for-byte unchanged.
- **FR-007**: New abstractions MUST remove demonstrated duplication or responsibility mixing.

## Success Criteria

### Measurable Outcomes

- **SC-001**: 100% of the existing automated tests pass without any test-file change.
- **SC-002**: Build completes with zero type errors.
- **SC-003**: All wallet operation outcomes map to exactly one of informational, warning, or error
  severity according to their status class.
- **SC-004**: Repeated positive-integer environment parsing is reduced to one production helper.
- **SC-005**: Response-envelope construction is removed from the use-case service into focused
  production helpers without adding runtime dependencies.

## Assumptions

- The existing suite defines the required behavior and is intentionally immutable for this work.
- Nest's built-in logger is sufficient; a new logging package would add complexity without value.
- Existing module boundaries and database transaction design remain authoritative.
