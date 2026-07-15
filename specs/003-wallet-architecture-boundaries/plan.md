# Implementation Plan: Wallet Architecture Boundaries

**Feature**: `003-wallet-architecture-boundaries` | **Date**: 2026-07-15

## Summary

Perform a behavior-preserving refactor inside the wallet feature. Add one application-owned persistence port and a Prisma adapter, pass a transaction-scoped port into idempotent work, translate known Prisma conflicts inside infrastructure, and enforce dependency direction with focused tests.

## Technical Context

**Stack**: Node.js 18+, TypeScript 5.9, NestJS 10, Prisma 6, PostgreSQL 16, Redis 7, Jest 30

**Constraints**: No API, schema, migration, dependency, environment, financial-rule, or existing-test-file changes. Preserve raw SQL semantics and transaction boundaries.

## Constitution Check

- [x] Ledger and exact-decimal behavior remain unchanged.
- [x] Conditional debits, locks, constraints, and PostgreSQL authority remain unchanged.
- [x] Idempotency and wallet effects still commit atomically.
- [x] Existing real-database evidence remains; focused tests are added first.
- [x] One demonstrated persistence boundary is added without speculative architecture.

## Architecture

```mermaid
flowchart LR
  HTTP[WalletController] --> APP[WalletService]
  APP --> PORT[WalletRepository port]
  IDEM[WalletIdempotencyExecutor] --> PORT
  ADAPTER[PrismaWalletRepository] --> PORT
  ADAPTER --> DB[(PostgreSQL)]
  IDEM --> DB
  APP --> CACHE[WalletBalanceCache port]
```

Dependencies point from transport to application contracts and from infrastructure adapters back to those contracts. The idempotency executor retains Prisma transaction ownership because the claim, wallet work, ledger, and stored response share one atomic unit. It constructs the transaction-scoped adapter supplied to application work.

## Key Changes

- Define a compact `WalletRepository` abstract provider and application records under `src/wallet/ports/`.
- Implement reads, balance writes, locks, ledger append, and completed-reference checks in `PrismaWalletRepository`.
- Change `IdempotentWork` from `Prisma.TransactionClient` to `WalletRepository` and bind each work callback to the active Prisma transaction.
- Remove Prisma imports, raw SQL, generated database records, and Prisma conflict inspection from `WalletService`.
- Translate only the completed-win unique conflict into a named domain failure in the adapter; rethrow unrelated failures unchanged.
- Register the repository adapter explicitly in `WalletModule`; retain singleton scope.
- Add a boundary test using source imports rather than a new architecture dependency.
- Update `DESIGN.md` to describe the port/adapter direction and error ownership.

## Error Flow

```mermaid
flowchart LR
  DB[(PostgreSQL/Prisma failure)] --> A{Prisma adapter recognizes it?}
  A -->|expected conflict| D[Wallet domain error]
  A -->|unknown| R[Rethrow unchanged]
  D --> F[Wallet exception filter]
  R --> F
  F --> H[Safe HTTP envelope]
```

Recovery catches remain only in idempotency execution for unique-claim replay and ambiguous transaction recovery. No catch logs and rethrows the same failure.

## Test Strategy

- Preserve and hash all existing tests.
- Add application unit tests using a fake repository, adapter unit tests for conflict translation/unknown propagation, provider-wiring coverage, and a dependency-boundary test.
- Retain the complete real PostgreSQL concurrency and integration suite as the primary correctness gate.
- Run all commands in `quickstart.md` and compare hashes after implementation.

## Complexity Tracking

No constitution exception is required. A generic repository, command bus, request scope, domain-event layer, and schema migration are explicitly rejected.
