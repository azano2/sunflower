# Implementation Plan: Clean Wallet Code

**Branch**: `002-clean-wallet-code` | **Date**: 2026-07-15 | **Spec**: [spec.md](spec.md)

## Summary

Perform a behavior-preserving refactor that extracts response construction and repeated numeric
configuration parsing from orchestration classes, improves names where intent is unclear, and maps
structured wallet events to useful Nest logger levels. Keep the current feature module and direct
Prisma transaction design; add no framework, repository layer, or logging dependency.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 18+

**Primary Dependencies**: NestJS 10, Prisma 6, built-in Nest `Logger`

**Storage**: PostgreSQL remains authoritative; Redis remains optional derived infrastructure

**Testing**: Existing Jest 30 unit, integration, concurrency, and bonus suites; test files immutable

**Target Platform**: Linux-compatible Node.js web service

**Project Type**: Single NestJS web service

**Performance Goals**: No measurable request-path regression

**Constraints**: Preserve API, persistence, concurrency, idempotency, and test behavior; avoid
speculative abstractions

**Scale/Scope**: Production files directly exhibiting responsibility mixing or repeated policy

## Constitution Check

- [x] Ledger, decimal, and atomic balance behavior is unchanged.
- [x] PostgreSQL concurrency and non-negative balance guarantees are unchanged.
- [x] Idempotency identity, replay, conflict, and in-flight behavior are unchanged.
- [x] Existing real-PostgreSQL evidence is retained; no test file may change by user constraint.
- [x] Scope is minimal and adds no production-scale infrastructure.

Post-design re-check: passed. The refactor moves pure presentation/configuration policy only and
does not alter transaction boundaries or financial state.

## Technical Decisions

### TD-001: Extract pure response mapping

Move success, error, history, and balance envelope construction to focused pure functions. This
reduces `WalletService` responsibilities without DI or class ceremony.

### TD-002: Centralize positive integer configuration

Use one helper for parsing positive integer environment values with explicit fallback. Preserve all
existing names and defaults.

### TD-003: Keep the built-in structured logger

Nest documents contextual logging and standard levels (`log`, `warn`, `error`). Retain structured
objects and select severity by HTTP outcome: below 400 is `log`, 400-499 is `warn`, and 500+ is
`error`. Optional Redis fail-open/fallback events remain warnings. No secrets or keys are added.

### TD-004: Preserve current boundaries

The controller is already thin, ports isolate Redis, and Prisma transaction ownership is explicit.
A repository layer or command bus would duplicate Prisma and Nest abstractions without solving a
current problem.

## Project Structure

```text
src/
├── common/configuration/positive-integer-configuration.ts
└── wallet/
    ├── wallet-response.ts
    ├── wallet.service.ts
    ├── wallet-idempotency.executor.ts
    ├── wallet-operation.logger.ts
    └── infrastructure/redis/
        ├── redis-wallet-balance-cache.ts
        └── redis-wallet-request-limiter.ts

tests/  # validation input only; no writes
```

**Structure Decision**: Add two small, dependency-free helpers beside their consumers. Keep the
existing vertical wallet feature and its infrastructure ports.

## Verification Strategy

1. Snapshot hashes for every file under `tests/` before implementation.
2. Build after mechanical extraction to catch type and import errors.
3. Run unchanged unit tests, then the complete suite when PostgreSQL/Redis are available.
4. Compare test hashes after implementation.
5. Search production code for duplicate environment integer parsing and unstructured `console` use.

## Complexity Tracking

No constitution violation or complexity exception is required.
