# Implementation Plan: Simplify Wallet Service

**Branch**: `004-simplify-wallet-service` | **Date**: 2026-07-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-simplify-wallet-service/spec.md`

## Summary

Refactor `WalletService` so mutation business rules, query behavior, and cross-cutting mutation
orchestration have clear ownership. Preserve `WalletIdempotencyExecutor`, the transaction-scoped
repository, PostgreSQL statements, lock order, transaction options, schema, public HTTP contract,
and all runtime semantics. Add a focused `WalletMutationCoordinator` for the existing identity,
idempotent execution, recovery, conflict translation, and post-commit invalidation envelope; move
balance/history reads to `WalletQueryService`; leave financial mutation rules in `WalletService`.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 18+

**Primary Dependencies**: NestJS 10, Prisma 6, Decimal.js; no new dependencies

**Storage**: PostgreSQL 16 authoritative ledger/balance/idempotency store; Redis 7 optional derived
cache and rate limiter; no storage changes

**Testing**: Jest 30, Supertest, Nest testing utilities, real PostgreSQL concurrency tests, optional
Redis integration tests

**Target Platform**: Linux-compatible Node.js web service

**Project Type**: Single NestJS web service

**Performance Goals**: No additional database or Redis calls and no material request-path overhead

**Constraints**: Behavior-preserving refactor only; preserve HTTP contract, ACID boundary, lock order,
idempotency identity/replay, ambiguous-failure recovery, rate-limit ordering, and post-commit cache
semantics; no schema, migration, SQL, transaction-option, or Temporal changes

**Scale/Scope**: Three focused wallet production units plus mechanical DI/controller/test updates;
existing deployment model of multiple stateless instances sharing PostgreSQL and Redis remains
unchanged

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] Ledger entries remain immutable, decimal-safe, and atomically paired with balance changes.
- [x] PostgreSQL conditional updates, row locks, constraints, and repository code remain unchanged.
- [x] Idempotency identity, exact replay, changed-request conflict, in-flight race, and ambiguous
      transaction recovery remain owned by the unchanged executor.
- [x] Existing characterization tests and real-PostgreSQL concurrency/rollback suites run before and
      after the refactor; a structural test is added before production reorganization.
- [x] Scope is limited to demonstrated responsibility mixing; Temporal and other speculative
      infrastructure are explicitly excluded.

Post-design re-check: passed. The design moves code around established safety boundaries and does
not alter a boundary or financial decision.

## Technical Decisions

### TD-001: Preserve the atomic core byte-for-byte

Do not edit `wallet-idempotency.executor.ts`, `prisma-wallet.repository.ts`, Prisma schema, or
migrations. The idempotency executor continues to start the interactive database transaction,
configure lock timeout, claim the key, supply a transaction-scoped repository, store the exact
outcome, and commit or roll back the unit. The repository continues to own conditional debit SQL,
reference locks, ledger insertion, and known uniqueness translation.

### TD-002: Extract one mutation coordinator

Move the existing cross-cutting application envelope from `WalletService` into
`WalletMutationCoordinator`:

1. Construct canonical amount and request identity.
2. Invoke the existing idempotency executor with the existing rate-limit context.
3. Resolve player and wallet inside the transaction-scoped repository.
4. Invoke the operation-specific financial rule supplied by `WalletService`.
5. Preserve the win uniqueness recovery path and conflict-to-outcome translation.
6. Invalidate the derived balance cache only after a successful committed outcome.

The coordinator introduces no new retry, transaction, or persistence behavior. Its API uses
distinct names for normal balance mutations and rollback execution so the exceptional shapes remain
visible rather than forced behind a speculative generic command framework.

### TD-003: Keep financial rules together in WalletService

`WalletService` retains deposit crediting, withdrawal/bet conditional debiting, win validation and
settlement, rollback eligibility and compensation, and ledger outcome construction. Public mutation
methods delegate once to the coordinator and then execute an operation-specific named method. Small
operation differences remain explicit; no command bus, handler-per-operation class hierarchy, or
Temporal workflow is introduced.

### TD-004: Give reads their own query service

Move transaction history and cached balance reads unchanged into `WalletQueryService`. The
controller delegates GET endpoints to this service and mutation endpoints to `WalletService`.
This removes cache-aside query concerns from the financial mutation class without adding a facade
that would merely relocate indirection.

### TD-005: Test the idempotency owner directly

Remove the public `WalletService.executeIdempotently` pass-through. Infrastructure integration tests
already construct `WalletIdempotencyExecutor`; call its existing `executeWithTransaction` method
directly. This changes only the test seam and makes the production public surface match ownership.

### TD-006: Preserve existing tests and add one structural guard

Run all existing suites unchanged except for mechanical dependency construction and the direct
idempotency-owner call. Do not delete, skip, relax, or rewrite financial assertions. Extend the
architecture test first so it fails until query/coordinator ownership exists and the test-only
pass-through is removed.

## Safety Boundary Map

| Guarantee                             | Authoritative owner after refactor                  | Change allowed                    |
| ------------------------------------- | --------------------------------------------------- | --------------------------------- |
| ACID claim/effect/ledger/outcome      | `WalletIdempotencyExecutor` interactive transaction | None                              |
| Conditional non-negative debit        | `PrismaWalletRepository.debitBalanceIfSufficient`   | None                              |
| Bet/rollback reference locking        | `PrismaWalletRepository` lock methods               | None                              |
| Win/rollback uniqueness               | PostgreSQL indexes plus repository translation      | None                              |
| Exact replay and conflict             | `WalletIdempotencyExecutor`                         | None                              |
| Ambiguous outcome recovery            | `WalletIdempotencyExecutor`                         | None                              |
| Business eligibility and compensation | `WalletService`                                     | Mechanical relocation/naming only |
| Post-commit cache invalidation        | `WalletMutationCoordinator`                         | Mechanical relocation only        |
| Cache-aside reads                     | `WalletQueryService`                                | Mechanical relocation only        |

## Preserved Transaction Flow

```mermaid
sequenceDiagram
  participant C as WalletController
  participant S as WalletService
  participant M as WalletMutationCoordinator
  participant I as WalletIdempotencyExecutor
  participant R as Transaction-scoped WalletRepository
  participant D as PostgreSQL
  participant B as Balance cache

  C->>S: validated mutation command
  S->>M: execute command + named financial operation
  M->>I: existing key, identity, work, rate-limit context
  I->>D: existing outcome lookup and rate-limit ordering
  I->>D: BEGIN, lock timeout, idempotency claim
  I->>R: supply transaction-scoped repository
  R->>D: wallet/reference lock or atomic balance update
  R->>D: append immutable ledger entry
  I->>D: store exact outcome and COMMIT
  I-->>M: committed outcome
  M->>B: invalidate only after successful outcome
  M-->>S: unchanged WalletOutcome
  S-->>C: unchanged WalletOutcome
```

## Project Structure

### Documentation (this feature)

```text
specs/004-simplify-wallet-service/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
src/wallet/
├── wallet.controller.ts                 # route delegation only
├── wallet.module.ts                     # focused provider registration
├── wallet.service.ts                    # mutation use cases and financial rules
├── wallet-query.service.ts              # history and cache-aside balance reads
├── wallet-mutation.coordinator.ts       # existing mutation execution envelope
├── wallet-idempotency.executor.ts       # unchanged atomic/idempotency boundary
├── ports/
│   ├── wallet-repository.ts             # unchanged persistence port
│   └── wallet-balance-cache.ts          # unchanged cache port
└── infrastructure/prisma/
    └── prisma-wallet.repository.ts      # unchanged SQL/lock boundary

tests/
├── wallet.architecture.unit.test.ts     # structural guard added first
├── wallet.service.unit.test.ts          # mutation/query ownership construction
├── wallet.idempotency.test.ts           # direct executor test seam
└── wallet.*.test.ts                     # existing behavior and safety suites
```

**Structure Decision**: Retain the existing vertical wallet feature. Add only one coordinator and
one query service; do not add generic application layers or operation-class hierarchies.

## Verification Strategy

1. Record the initial build, lint, formatting, unit, integration, concurrency, bonus,
   Redis-independent, and open-handle diagnostic results.
2. Add the architecture assertion first and observe its expected structural failure.
3. Extract query behavior mechanically; run build, unit, contract, history, and cache tests.
4. Extract mutation coordination mechanically; run build, unit, idempotency, rollback, rate-limit,
   cache, persistence, and integration tests.
5. Remove the test-only service pass-through and point infrastructure tests at the existing executor;
   run idempotency tests.
6. Run the complete suite, concurrency suite, Redis-independent gate, lint, format check, and
   open-handle diagnostic.
7. Search for Temporal dependencies, schema/migration edits, forbidden infrastructure imports, the
   removed pass-through, skipped tests, and stale similarly named execution helpers.

## Risk Controls

- **Risk: moving cache invalidation changes error capture scope.** Keep invalidation after the
  idempotency/conflict handling returns, exactly as today; never wrap it in idempotency translation.
- **Risk: win uniqueness recovery changes replay semantics.** Move the recovery callback unchanged
  and retain the second idempotent execution that stores the deterministic rejection.
- **Risk: rollback currency lookup moves inside the transaction.** Keep the lookup before identity
  construction and preserve `UNKNOWN` identity fallback plus no-invalidation behavior when absent.
- **Risk: DI reorganization changes runtime providers.** Register concrete focused services in the
  same module and validate the full Nest application contract suite.
- **Risk: structural tests replace behavioral evidence.** Structural assertions supplement and do
  not replace any existing integration or concurrency test.

## Complexity Tracking

No constitution violation or complexity exception is required.
