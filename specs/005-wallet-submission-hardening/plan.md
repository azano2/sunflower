# Implementation Plan: Wallet Submission Hardening

**Branch**: `005-wallet-submission-hardening` | **Date**: 2026-07-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-wallet-submission-hardening/spec.md`

## Summary

Close the remaining rubric and reviewer-confidence gaps without changing the proven PostgreSQL
correctness core. Normalize supported numeric money inside a conservative exact range, remove the
stale balance-cache bonus, align public errors with the assignment, collapse one command
orchestration layer, remove test-only production seams, and replace fragmented development evidence
with one clean-checkout submission guide. Every behavior change starts with a failing test; the
existing atomic debit, ledger, idempotency, lock, settlement, and rollback paths remain protected by
the full real-PostgreSQL suite.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 18+

**Primary Dependencies**: NestJS 10, Prisma 6, Decimal.js, ioredis; no new runtime dependency

**Storage**: PostgreSQL 16 remains authoritative for wallets, ledger, and idempotency; Redis 7 remains
optional for rate limiting only

**Testing**: Jest 30, Supertest, Nest testing utilities, real PostgreSQL and two-application
concurrency tests

**Target Platform**: Linux-compatible Node.js web service

**Project Type**: Single NestJS service

**Performance Goals**: Preserve the current bounded wallet transaction; balance reads perform one
indexed authoritative wallet lookup; no new network hop enters the financial write transaction

**Constraints**: Preserve all required endpoints and numeric request examples; no new financial
feature, transaction authority, distributed component, or schema migration; exact supported amounts;
no negative balances; exact idempotent replay

**Scale/Scope**: One wallet feature, five required routes, two retained bonus routes, one shared
PostgreSQL database across stateless API instances

## Constitution Check

_GATE: evaluated before research and re-checked after design._

- [x] Ledger entries remain immutable, decimal-safe, and atomically paired with balance changes.
- [x] Conditional debits, row locks, uniqueness constraints, and non-negative checks remain in PostgreSQL.
- [x] Idempotency identity, replay, conflict, concurrent-first-use, and ambiguous-outcome behavior remain intact.
- [x] Changes are test-first and retain real-PostgreSQL concurrency and rollback evidence.
- [x] Core scope is minimal; the inconsistent cache bonus is removed instead of adding an outbox or distributed repair worker.

Post-design re-check: passed. No constitutional exception is required. The plan reduces runtime
surface area while preserving every financial safety boundary.

## Rubric Closure Map

| Rubric area           | Existing evidence retained                                                  | Gap closed by this feature                                                                                   | Completion evidence                                        |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Correctness (30%)     | Atomic wallet/ledger/idempotency transaction, constraints, settlement locks | Exact numeric boundary and exact documented errors                                                           | Money boundary tests, full contracts, reconciliation       |
| Concurrency (25%)     | Conditional debit and two-instance tests                                    | No algorithm change; add protected-boundary regression gate                                                  | Repeated debit, credit, win, rollback, duplicate-key races |
| Code quality (20%)    | Thin controller, focused repository, typed results                          | Remove coordinator hop, test-only transaction API, hidden constructor fallbacks, ORM-owned application types | Unit tests plus dependency-boundary lint/search            |
| Testing (15%)         | Complete passing suite and high coverage                                    | Add unsafe-money, clean contract, and stale-cache regression cases                                           | Full suite, coverage, no skipped tests                     |
| Design thinking (10%) | Trade-offs and 10x/100x discussion                                          | Demonstrate restraint by removing a bonus whose consistency cost exceeds assignment value                    | Concise README and design rationale                        |

## Technical Decisions

### TD-001: Preserve the PostgreSQL atomic core

Keep the existing `READ COMMITTED` interactive transaction, lock timeout, idempotency claim,
conditional debit SQL, referenced-transaction locks, ledger insertion, stored outcome, and commit
order. PostgreSQL documents that a competing updater waits and then re-evaluates its `WHERE`
predicate against the updated row, which is exactly why `balance >= amount` prevents overspending.

Source: [PostgreSQL transaction isolation](https://www.postgresql.org/docs/16/transaction-iso.html)

Prisma continues to provide bounded `maxWait`, `timeout`, and explicit isolation options. No network
call is added inside the transaction.

Source: [Prisma transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)

### TD-002: Define the supported numeric money range explicitly

Retain JSON numeric `amount` for README compatibility, but stop pretending the complete
`DECIMAL(18,2)` range is safely representable at the HTTP boundary. Set the public maximum to
`1,000,000,000.00` coins and continue requiring positive values with at most two decimal places.
Within this conservative range, the parsed number's cent steps are distinguishable and its decimal
text can be normalized safely.

`MoneyAmount.from` remains the single constructor and will:

1. Reject non-number, non-finite, zero, negative, over-precision, and above-maximum values.
2. Convert the parsed value to decimal text exactly once.
3. Convert to integer cents and require an integral result.
4. Construct the internal decimal from cents, not binary arithmetic.
5. Serialize as fixed two-decimal text for identity, storage, and response.

RFC 8259 warns that JSON number interoperability is bounded by binary numeric precision; accepting a
database range larger than the transport can represent creates a false correctness claim.

Source: [RFC 8259, JSON numbers](https://www.rfc-editor.org/rfc/rfc8259.html#section-6)

Rejected alternatives:

- Changing `amount` to string: exact, but breaks the supplied request contract.
- Accepting both string and number: broadens the assignment API without a requirement.
- Lossless/raw JSON parser: adds dependency and request-pipeline complexity for hypothetical values.
- Keeping the `DECIMAL(18,2)` maximum: permits silent transport rounding.

### TD-003: Remove the Redis balance cache bonus

Delete `WalletBalanceCache`, `RedisWalletBalanceCache`, its module binding, cache-aside reads, and
post-command invalidation. Keep the optional `GET /balance` endpoint, but read PostgreSQL directly.
Keep Redis rate limiting because it does not authorize financial effects and already fails open.

Cache-aside explicitly does not guarantee consistency and is best suited to data that tolerates
staleness. Strong read-after-write behavior would require write-through coordination or durable
repair intent such as an outbox, which is disproportionate for this assignment.

Sources:

- [Azure Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside)
- [Write-through caching trade-offs](https://learn.microsoft.com/en-us/azure/architecture/databases/architecture/write-through-caching-azure-sql-managed-redis)

This deliberately gives up one optional bonus to improve correctness, simplicity, and explanatory
honesty. PostgreSQL is already fast enough for an indexed single-wallet read at assignment scale.

### TD-004: Collapse one command orchestration layer

Remove `WalletCommandCoordinator`. Move its request normalization, wallet resolution, conflict
translation, and operation dispatch into private, intention-revealing methods on
`WalletCommandService`. Keep `WalletCommandProcessor` as the single atomic/idempotency executor and
`PrismaWalletRepository` as the SQL/lock adapter.

Target command path:

```mermaid
flowchart LR
  HTTP[WalletController] --> SERVICE[WalletCommandService]
  SERVICE --> PROCESSOR[WalletCommandProcessor]
  PROCESSOR --> REPOSITORY[PrismaWalletRepository]
  REPOSITORY --> DB[(PostgreSQL)]
  HTTP --> QUERY[WalletQueryService]
  QUERY --> REPOSITORY
```

Ownership:

| Owner                    | Responsibility                                                                  |
| ------------------------ | ------------------------------------------------------------------------------- |
| `WalletController`       | Extract validated transport input and present results                           |
| `WalletCommandService`   | Command intent, player/wallet eligibility, and financial policy                 |
| `WalletCommandProcessor` | Durable replay/claim, bounded transaction, rate-limit ordering, outcome storage |
| `PrismaWalletRepository` | Prisma queries, conditional SQL, row locks, ledger writes, known DB conflicts   |
| `WalletQueryService`     | Authoritative history and balance queries                                       |

Do not add handler classes, a command bus, CQRS framework, generic unit-of-work hierarchy, or another
facade. Small explicit command differences are preferable to another callback abstraction.

### TD-005: Remove boundary theater and test-only production APIs

- Replace Prisma-owned enum imports in application response/command types with application-owned
  string unions that match the persisted values.
- Use Decimal.js as the money value type outside the Prisma adapter.
- Require constructor dependencies; remove default `new WalletHttpResponseMapper()` and optional
  repository fallbacks used only by direct unit construction.
- Remove `processWithTransaction` from the production processor. Rewrite its tests against the public
  `process` path and observable durable results. Do not replace behavior assertions with source-text
  assertions.
- Delete brittle tests that inspect source code strings. Enforce import boundaries through lint/static
  configuration or a small import graph test that checks module imports, not class spelling.

The goal is not pure hexagonal architecture. The goal is an honest, compact boundary: application
policy does not import ORM-generated types, while the atomic processor and repository are explicitly
database-aware.

### TD-006: Make the public contract executable

- Match the README withdrawal message exactly.
- Keep the standard `{ error, message }` envelope for all failures.
- Preserve `Retry-After` for rate limiting.
- Add contract cases for every documented success/error example and the new numeric maximum.
- Validate stored replay decoding defensively; malformed stored outcomes become
  `TEMPORARY_UNAVAILABLE`, never unchecked application values.

The existing idempotency fingerprint and exact completed-result replay remain. The current IETF
draft recommends request fingerprints and returning the previously completed success or error for a
duplicate request.

Source: [IETF Idempotency-Key draft](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header)

### TD-007: Present one current submission

1. Preserve the original brief as `ASSIGNMENT.md`.
2. Replace root `README.md` with a concise solution guide: guarantees, architecture, clean-checkout
   setup, API examples, test commands, and links to the original brief/design.
3. Reduce `DESIGN.md` to the decisions an evaluator needs: invariants, command flow, concurrency,
   idempotency, trade-offs, and 10x/100x notes.
4. Remove stale implementation diaries, refactor hashes, recorded test totals, and duplicate plans
   from the evaluator-facing submission.
5. Add CI with PostgreSQL and Redis services running typecheck, lint, format check, migrations, and
   the complete test suite.
6. Never claim a score or guarantee evaluator judgment; present reproducible evidence.

## Data and Contract Impact

- No Prisma schema or migration change.
- Existing wallet, transaction, and idempotency rows remain compatible.
- Numeric request maximum becomes explicit and smaller than the storage maximum.
- Balance reads stop using Redis; response shape stays unchanged.
- Required endpoint paths, authentication, idempotency headers, success bodies, and status codes stay unchanged.
- The withdrawal error message is corrected to the published contract.

See [data-model.md](data-model.md) and [contracts/openapi.yaml](contracts/openapi.yaml).

## Test-First Execution Sequence

### Phase A - Freeze the baseline

Run typecheck, lint, format, unit, integration, concurrency, bonus, Redis-off, open-handle, and coverage
gates. Record commands, not hard-coded totals. Save no generated output in the repository.

### Phase B - Exact money and contract

1. Add failing unit/HTTP tests for the maximum, first value above it, unsafe large values, and exact
   cents in response/ledger/replay.
2. Add failing exact-message and header contract tests.
3. Implement the smallest `MoneyAmount` and error changes.
4. Run money, contract, idempotency, persistence, and integration suites.

### Phase C - Authoritative balance reads

1. Add a failing deterministic stale-fill race test around the current cache.
2. Change balance reads to PostgreSQL and remove cache invalidation from commands.
3. Remove only cache-specific runtime code/tests; retain balance contract, Redis-outage, and command
   correctness coverage in authoritative-read form.
4. Run query, contract, command, rate-limit, and concurrency suites with Redis both running and stopped.

### Phase D - Simplify boundaries

1. Add failing ownership/import checks that express behavior and dependency direction without class-name text matching.
2. Fold coordinator behavior into `WalletCommandService` one path at a time.
3. Remove constructor fallbacks, ORM-owned application types, and `processWithTransaction`.
4. Run focused tests after each move; run the complete suite before deleting the coordinator.

### Phase E - Submission packaging

1. Write the clean-checkout README and concise design document.
2. Validate setup in a database created from an empty volume and without an ignored `.env`.
3. Add CI and run the same commands locally.
4. Remove or exclude internal planning/refactor evidence from the evaluator-facing branch/archive.

### Phase F - Final gates

- Empty-database migration and seed.
- Typecheck, lint, format check.
- Unit, integration, concurrency, rollback, rate-limit, Redis-off, open-handle, and coverage suites.
- Repeat concurrency boundary tests enough times to catch flaky races.
- Search for skipped tests, stale names, old amounts/messages, secret files, generated output, and
  undocumented environment requirements.
- Manually trace one deposit, one insufficient withdrawal, one concurrent duplicate, one win, and one rollback.

## Risk Controls

| Risk                                             | Control                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Money cap surprises clients                      | Publish it in validation errors, OpenAPI, README, and boundary tests                         |
| Simplification changes transaction scope         | Do not move transaction/repository SQL; run concurrency and rollback suites after every step |
| Idempotent replay changes after type cleanup     | Compare sequential and concurrent replay status/body/ledger counts byte-for-byte             |
| Cache removal accidentally affects rate limiting | Keep Redis connection and limiter tests isolated; remove only the balance-cache binding      |
| Tests are weakened to make refactor pass         | Preserve financial assertions and compare test inventory before/after                        |
| Documentation becomes stale again                | Avoid recorded totals; document executable commands and let CI provide current evidence      |

## Project Structure

### Feature artifacts

```text
specs/005-wallet-submission-hardening/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/openapi.yaml
└── checklists/requirements.md
```

### Target evaluator-facing structure

```text
README.md
ASSIGNMENT.md
DESIGN.md
src/wallet/
├── wallet.controller.ts
├── wallet-command.service.ts
├── wallet-command.processor.ts
├── wallet-query.service.ts
├── wallet-http-response.mapper.ts
├── wallet-operation-results.ts
├── wallet.money.ts
├── wallet.types.ts
├── ports/
└── infrastructure/
tests/
prisma/
```

**Structure Decision**: Retain the vertical wallet feature and existing persistence adapter. Delete
one orchestration class and one optional caching subsystem; do not create replacement layers.

## Complexity Tracking

No constitution violation or justified complexity exception remains.
