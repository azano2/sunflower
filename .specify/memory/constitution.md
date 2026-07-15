<!--
Sync Impact Report
- Version change: unratified template -> 1.0.0
- Added principles:
  - I. Financial State Is Auditable and Exact
  - II. Concurrency Guarantees Live in PostgreSQL
  - III. Financial Writes Are Atomic and Idempotent
  - IV. Correctness Is Proven with Tests
  - V. Keep the Assignment Small and Explicit
- Added sections:
  - Technical and Domain Constraints
  - Development Workflow and Quality Gates
- Removed sections: none; template placeholders were replaced.
- Templates:
  - ✅ .specify/templates/plan-template.md
  - ✅ .specify/templates/spec-template.md
  - ✅ .specify/templates/tasks-template.md
  - ✅ .specify/templates/checklist-template.md (already compatible)
- Runtime guidance:
  - ✅ README.md reviewed; no constitution-specific update required.
- Command guidance:
  - ✅ .agents/skills/speckit-*/SKILL.md reviewed; no stale agent-specific references found.
- Deferred items: none.
-->

# Player Wallet Service Constitution

## Core Principles

### I. Financial State Is Auditable and Exact

Every successful money movement MUST create an immutable ledger entry using fixed-scale decimal
amounts. The mutable wallet balance MAY be used as the efficient current-state projection, but it
MUST be updated in the same database transaction as its ledger entry and MUST be reconcilable from
completed ledger entries. Money MUST NOT use binary floating-point arithmetic after request parsing,
and API responses MUST serialize money as strings. Existing ledger entries MUST NOT be deleted or
rewritten to reverse business effects; reversals use compensating entries. These rules make every
balance change explainable and prevent silent rounding or history corruption.

### II. Concurrency Guarantees Live in PostgreSQL

Correctness MUST hold with multiple stateless API instances sharing one PostgreSQL database.
Process-local locks, Redis locks, and read-then-write application checks MUST NOT be the primary
balance guarantee. Mutations to one wallet MUST serialize at the database boundary through a
documented row-lock or atomic conditional-update strategy. Debit operations MUST enforce
`balance >= amount` in the write predicate or an equivalent locked invariant, and the database MUST
also reject negative stored balances. Retryable transaction failures, lock timeouts, and unique-key
races MUST be handled deterministically and with bounded retries where safe.

### III. Financial Writes Are Atomic and Idempotent

Idempotency reservation, request identity validation, wallet mutation, ledger insertion, and any
settlement link MUST commit or roll back as one unit. Every mutating endpoint MUST require an
idempotency key with a database-enforced uniqueness scope and MUST bind the key to the operation,
player, currency, and canonical request payload. An exact duplicate MUST replay the original status
and response without another side effect; reuse with a different request MUST return a conflict.
Concurrent duplicates MUST converge on one committed result or a documented retryable in-flight
response. A win MUST settle one valid bet at most once, enforced by a database constraint rather
than only an application query.

### IV. Correctness Is Proven with Tests

Behavior changes MUST follow red-green-refactor: write a failing test, add the smallest production
change, then simplify. Core endpoint contracts and domain errors MUST have automated coverage.
Concurrency, idempotency, transaction rollback, balance integrity, and settlement uniqueness MUST
be tested against a real PostgreSQL instance; mocks cannot prove these guarantees. At least one test
MUST launch simultaneous independent requests and assert the exact successful-debit count, final
balance, and ledger count. Build and test commands MUST pass before implementation is considered
complete.

### V. Keep the Assignment Small and Explicit

The implementation MUST preserve the existing NestJS feature module and keep controllers thin,
with wallet use cases and transaction boundaries owned by a focused service. New abstraction layers,
distributed components, or patterns MUST solve a demonstrated requirement; speculative production
infrastructure is prohibited. Core correctness takes priority over bonus work. Redis MUST remain an
optional derived read cache or rate-limit store and MUST never become the financial source of truth.
Production-scale alternatives MAY be documented, but home-assignment code MUST favor a compact,
readable design that can be explained and tested within the stated time expectation.

## Technical and Domain Constraints

- The required stack is Node.js 18+, TypeScript, NestJS 10, Prisma 6, PostgreSQL 16, Jest, and
  Supertest. Redis 7 is optional bonus infrastructure.
- PostgreSQL is the authoritative store. Each player has at most one wallet per currency.
- Amounts are positive, have at most two fractional digits, and fit `DECIMAL(18,2)`; supported
  currencies for this assignment are the seeded `SC` and `GC` wallets.
- All wallet routes retain the provided API-key guard and documented error envelope.
- Required scope is deposit, withdrawal, bet, win settlement, and paginated transaction history.
  Rollback, caching, rate limiting, and a design document are separately gated bonuses.
- Logs MUST exclude API keys and other credentials. Operational logs SHOULD contain request or
  idempotency correlation, operation, outcome, and retry classification without exposing secrets.

## Development Workflow and Quality Gates

1. Inventory README requirements, schema, migrations, source, tests, configuration, and scripts.
2. Complete specification and clarification before fixing technical design decisions.
3. Record the data model, constraints, transaction boundaries, lock ordering, idempotency state
   machine, response/error mapping, and alternatives in the plan.
4. Map every required behavior and acceptance criterion to a dependency-ordered test-first task.
5. Run cross-artifact analysis. No critical constitution conflict, unowned requirement, or unresolved
   correctness ambiguity may remain before implementation.
6. During implementation, complete core phases and their PostgreSQL-backed checkpoints before any
   bonus phase. A failed correctness checkpoint blocks subsequent work.
7. After implementation, run convergence until the code, tests, spec, plan, and tasks agree.

## Governance

This constitution governs all feature artifacts and overrides conflicting local planning guidance.
Amendments require a documented rationale, a semantic version bump, an impact report, and updates to
dependent templates or artifacts. MAJOR changes remove or redefine a principle, MINOR changes add or
materially expand a principle, and PATCH changes clarify wording without changing obligations. Every
plan, analysis, and code review MUST evaluate the current constitution gates. Any exception MUST be
explicitly justified in the plan's Complexity Tracking section and cannot waive financial correctness,
database-backed concurrency, atomicity, idempotency, or required test evidence.

**Version**: 1.0.0 | **Ratified**: 2026-07-15 | **Last Amended**: 2026-07-15
