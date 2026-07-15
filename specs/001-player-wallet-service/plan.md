# Implementation Plan: Concurrent Player Wallet Service

**Branch**: `001-player-wallet-service` | **Date**: 2026-07-15 | **Spec**: [spec.md](spec.md)

**Input**: Build the five wallet endpoints in `README.md` with database-backed concurrency,
idempotency, immutable transaction history, exact decimal money, and tests. Implementation is
explicitly deferred until a later `$speckit-implement` phase.

## Summary

Implement a thin NestJS controller over a focused `WalletService`. PostgreSQL remains the source of
truth. Each mutation runs in one short Prisma interactive transaction that first claims the
idempotency key, atomically updates one wallet row, appends one immutable transaction, stores the
exact response, and commits. Debits use `UPDATE ... WHERE balance >= amount RETURNING balance`, which
is the linearization point. PostgreSQL's `READ COMMITTED` re-checks this predicate after waiting for a
concurrent writer, preventing overspend without blanket serializable retries. Database checks and
unique indexes backstop non-negative balance, positive amounts, global idempotency, and one win per
bet.

The core uses the existing wallet transaction table as an append-only single-wallet ledger and the
wallet balance as its transactional projection. A generalized double-entry engine, Redis locks,
event streaming, and sharding are production-scale notes, not home-assignment code.

## Technical Context

**Language/Version**: TypeScript 5.9 targeting ES2022; Node.js 18+

**Primary Dependencies**: NestJS 10, Prisma Client 6, class-validator 0.14, decimal.js 10

**Storage**: PostgreSQL 16 authoritative; Redis 7 optional bonus cache/rate-limit store

**Testing**: Jest 30, ts-jest 29, `@nestjs/testing` 10, Supertest 7, real PostgreSQL integration

**Target Platform**: Stateless Linux/container-friendly HTTP service; local Docker Compose for the
assignment

**Project Type**: Single NestJS web service

**Performance Goals**: No latency or throughput SLO is supplied. Preserve parallelism across
different wallets and serialize only writers contending for the same wallet or bet. Prove at least 20
simultaneous operations in automated tests.

**Constraints**: Exact `DECIMAL(18,2)` money; no negative balance; five documented endpoints; exact
idempotent replay; 2–3 hour assignment scope; API-key guard retained; standardized error envelope

**Scale/Scope**: Platform context says hundreds of thousands of concurrent players and multiple API
instances. Core assignment scope is five seeded players, two wallets each, and no cross-wallet
transfer. Design must be distributed-safe even though load benchmarking is not required.

## Constitution Check

_GATE: Passed before research and re-checked after design._

- [x] Ledger entries are immutable, decimal-safe, and atomically paired with balance changes.
- [x] Concurrency and non-negative balance guarantees are enforced in PostgreSQL.
- [x] Idempotency identity, replay, conflict, and in-flight behavior are specified.
- [x] Tests are planned first, including real-PostgreSQL concurrency and rollback evidence.
- [x] Core scope is minimal; bonuses and production-scale alternatives are separately gated.

Post-design re-check: all gates pass. No constitution exception or Complexity Tracking entry is
needed.

## Requirements Inventory

### Required behavior

| Area              | README requirement                          | Planned evidence                             |
| ----------------- | ------------------------------------------- | -------------------------------------------- |
| Deposit           | Credit wallet; return `DEPOSIT` and balance | Contract + integration + exact-decimal test  |
| Withdrawal        | Debit or `INSUFFICIENT_BALANCE`             | Conditional-update integration test          |
| Bet               | Debit, retain `gameId`                      | Contract + integration test                  |
| Win               | Credit one valid referenced bet             | Relationship + concurrent-settlement tests   |
| History           | Currency-filtered page/limit, totals        | Stable-order/pagination tests                |
| Idempotency       | Same key returns original result            | Sequential and simultaneous replay tests     |
| Concurrency       | Simultaneous requests never corrupt balance | Two-app shared-DB race tests                 |
| Balance integrity | Balance never negative                      | SQL check + debit predicate + reconciliation |
| Authentication    | API key on wallet routes; public health     | Existing tests retained and expanded         |
| Errors            | `{ error, message }`                        | Filter/contract test matrix                  |
| Tests             | Unit/integration plus concurrency proof     | TDD tasks and core gate                      |

### Existing repository findings

- Controllers are stubs and `WalletModule` has no service/provider.
- DTOs validate positive numbers and strings but not two-decimal precision, upper bounds, or the
  idempotency header.
- The schema already has `Player`, `Wallet`, `Transaction`, relevant enums, wallet uniqueness, and a
  unique nullable transaction idempotency key.
- The schema lacks a response-bearing idempotency record, non-negative/positive checks, stable history
  index, and one-win-per-bet constraint.
- Tests cover health, API-key behavior, and stub `501` responses only. No wallet or concurrency tests
  exist.
- `npm test` currently uses both `--forceExit` and `--detectOpenHandles`; later cleanup should prove
  resources close normally and use a single DB integration worker.
- Docker Compose supplies PostgreSQL 16 and Redis 7. Redis is optional in core.

## External Research Decisions

The full source-linked record is in [research.md](research.md). Key conclusions:

1. Completed ledger entries are immutable; reversal uses a new compensating entry. A balance cache or
   projection must be tied atomically to its ledger entry and reconcilable.
2. PostgreSQL `READ COMMITTED` is sufficient for a predetermined wallet row when debit is one
   conditional atomic update. A waiting updater re-evaluates its predicate on the committed row.
3. Prisma interactive transactions fit dependent writes; keep them short and use parameterized raw
   SQL only for database capabilities not cleanly surfaced by Prisma.
4. A dedicated idempotency record is required to replay exact status/body and reject changed payloads;
   a unique transaction key alone is insufficient.
5. Nest's full testing application plus Supertest and real PostgreSQL is the relevant proof layer.
   Separate API instances sharing one DB expose unsafe process-local locking.

## Architecture

```mermaid
flowchart LR
  C[Game platform client] --> LB[Load balancer]
  LB --> A1[NestJS instance A]
  LB --> A2[NestJS instance B]

  subgraph API[Wallet feature per instance]
    G[ApiKeyGuard + ValidationPipe]
    WC[WalletController]
    WS[WalletService]
    EF[WalletExceptionFilter]
    G --> WC --> WS
    WS -. domain error .-> EF
  end

  A1 --> G
  A2 --> G
  WS --> P[PrismaService]
  P --> DB[(PostgreSQL 16\nwallet + immutable ledger + idempotency)]
  WS -. bonus reads/rate limit only .-> R[(Redis 7)]
```

### Responsibility boundaries

| Component                 | Responsibility                                                             | Explicitly not responsible for                     |
| ------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------- |
| `WalletController`        | HTTP inputs, header extraction, delegating use cases                       | Balance checks, transactions, Prisma errors        |
| DTOs/header pipe          | Shape, positive/two-decimal/range validation                               | Database existence or balance decisions            |
| `WalletService`           | Use-case orchestration, transaction boundaries, canonical request identity | HTTP exception construction, Redis truth           |
| Domain errors/result type | Stable error codes/messages                                                | Database access                                    |
| Exception filter          | Map domain/infrastructure classifications to HTTP envelope                 | Deciding business outcomes                         |
| `PrismaService`           | Connection lifecycle and transaction client                                | Wallet business rules                              |
| PostgreSQL                | Atomicity, row serialization, constraints, durable replay                  | HTTP authentication/format validation              |
| Redis bonus               | Derived balance reads and atomic rate counters                             | Debit authorization, ledger, idempotency authority |

No repository interface is planned. Prisma is already the project data-access boundary, and adding an
interface with one implementation would consume assignment time without reducing risk.

## Data Model Decisions

See [data-model.md](data-model.md) for fields and state diagrams.

### Core migration

1. Add `IdempotencyRecord` with key, operation, player/currency identity, canonical request hash,
   internal status, exact HTTP status/body, timestamps, and optional one-to-one transaction.
2. Link each new financial `Transaction` to its required idempotency key.
3. Add database checks:
   - wallet balance is non-negative;
   - transaction amount is positive.
4. Add history index `(walletId, createdAt DESC, id DESC)`.
5. Add partial unique index for one completed `WIN` per `referenceId`.
6. Add the analogous rollback index only if that bonus is implemented.

### Ledger scope

`Transaction` is an immutable per-wallet ledger of absolute positive amounts. Type determines sign:

| Type         |        Balance delta | Reference                   |
| ------------ | -------------------: | --------------------------- |
| `DEPOSIT`    |            `+amount` | none                        |
| `WITHDRAWAL` |            `-amount` | none                        |
| `BET`        |            `-amount` | `metadata.gameId`           |
| `WIN`        |            `+amount` | required bet transaction ID |
| `ROLLBACK`   | opposite of original | original transaction ID     |

The stored wallet balance is an efficient projection. Tests reconcile it from a known opening balance
and all completed deltas. Production evolution would introduce balanced entries and counter-accounts
before real-money custody or cross-player transfers.

### Money boundary

- Keep JSON numeric `amount` because README specifies it.
- Add at-most-two-decimal and maximum-value validators.
- Convert immediately after validation to `Prisma.Decimal` using a decimal string.
- Perform arithmetic only in PostgreSQL/Decimal.
- Return `amount` and `balance` using fixed two-decimal strings.

## Concurrency-Control Decision

### Chosen hybrid

| Invariant                | Mechanism                                           | Linearization point   |
| ------------------------ | --------------------------------------------------- | --------------------- |
| No overspend             | Conditional atomic debit + balance check constraint | Wallet `UPDATE`       |
| Credits not lost         | Atomic increment                                    | Wallet `UPDATE`       |
| Ledger and balance agree | One DB transaction                                  | Transaction commit    |
| Same key one effect      | Unique idempotency claim before wallet write        | Claim insert/commit   |
| One win per bet          | Referenced-bet row lock + partial unique index      | Bet lock + win insert |
| Stable history           | Composite sort and index                            | Read query snapshot   |

Use explicit `READ COMMITTED` in code to document intent even though it is PostgreSQL's default.

### Debit race

```mermaid
sequenceDiagram
  participant A as Request A: debit 100
  participant B as Request B: debit 100
  participant D as PostgreSQL wallet: 150

  A->>D: conditional UPDATE balance >= 100
  D-->>A: balance = 50; row locked
  B->>D: conditional UPDATE balance >= 100
  Note over B,D: waits for A's row lock
  A->>D: insert ledger + stored response
  A->>D: COMMIT
  Note over B,D: WHERE re-evaluated against balance 50
  D-->>B: 0 rows updated
  B->>D: store INSUFFICIENT_BALANCE result
  B->>D: COMMIT
```

Exactly one debit succeeds. The database check protects against any future writer that bypasses the
service predicate.

### Why not serializable by default

The core invariant touches one known wallet row. Atomic row updates already serialize that resource,
so serializable snapshot isolation adds retryable aborts and monitoring overhead without making this
case safer. Use serializable plus whole-transaction `P2034` retry if later requirements add transfers,
aggregate limits, or predicate-based invariants across rows.

### Lock order and timeout policy

All mutation paths use one order:

1. claim idempotency key;
2. lock a referenced immutable transaction when applicable (win/rollback);
3. update/lock wallet;
4. insert ledger and finalize response.

Keep transactions database-only. Proposed starting limits: Prisma `maxWait` 2 seconds and transaction
`timeout` 5 seconds, configurable for tests/deployment. A timeout or ambiguous connection result maps
to `503 TEMPORARY_UNAVAILABLE`; the client retries the same idempotency key. Before returning a
transient result after an ambiguous failure, check for a completed idempotency record so a committed
success is replayed.

## Idempotency Strategy

### Identity

Canonical request identity includes version, operation, player ID, currency, amount fixed to two
decimals, and sorted operation-specific fields. Hash with SHA-256 and retain operation/player/currency
as separate diagnostic fields. The service never logs the raw key or body.

### First execution flow

```mermaid
sequenceDiagram
  participant C as Client
  participant A as NestJS API
  participant D as PostgreSQL

  C->>A: POST mutation + API key + idempotency key
  A->>A: authenticate and validate/canonicalize
  A->>D: BEGIN READ COMMITTED
  A->>D: INSERT IdempotencyRecord(PROCESSING)
  A->>D: lock/update wallet or validate referenced bet
  alt success
    A->>D: INSERT immutable Transaction
    A->>D: store 200 + exact response JSON
  else deterministic domain rejection
    A->>D: store 4xx + exact error JSON; no ledger effect
  end
  A->>D: COMMIT
  A-->>C: stored status and body
```

Do not throw to represent a deterministic domain rejection inside the callback; return a typed outcome
so the rejected idempotency result commits. Throw only for infrastructure/unexpected failures that
must roll back everything.

### Duplicate flow

```mermaid
flowchart TD
  Q[Validated request] --> I[Attempt unique idempotency INSERT]
  I -->|inserted| E[Execute once in same transaction]
  I -->|P2002 after winner commits| R[Read stored record outside aborted transaction]
  R --> M{Identity/hash equal?}
  M -->|yes| P[Replay exact stored status/body]
  M -->|no| X[409 IDEMPOTENCY_KEY_CONFLICT]
  I -->|winner rolled back| T[Retry claim once within bounded policy]
```

A concurrent duplicate blocks at the unique insert rather than reaching the wallet. No separately
committed `PROCESSING` record or lease-recovery worker is needed for the assignment.

### Stored versus unstored outcomes

| Outcome                                | Store?                              | Reason                                              |
| -------------------------------------- | ----------------------------------- | --------------------------------------------------- |
| Successful wallet mutation             | Yes                                 | Must replay exact generated transaction/balance     |
| Insufficient balance                   | Yes                                 | Deterministic executed domain outcome               |
| Bet not found/already settled          | Yes                                 | Deterministic executed domain outcome               |
| Missing player/wallet                  | Yes                                 | Entities are not created by this service            |
| API-key failure                        | No                                  | Request did not enter wallet use case               |
| DTO/header validation failure          | No                                  | Endpoint execution did not begin                    |
| DB timeout/deadlock/connection failure | No, unless completion record exists | No known committed effect; safe same-key retry      |
| Unexpected 500                         | No                                  | Do not freeze transient defects as a durable result |

## Transaction Flows

### Deposit

1. Validate/canonicalize and claim idempotency.
2. Resolve player and exact currency wallet; store deterministic not-found result if absent.
3. Atomic increment returning the new balance.
4. Insert `DEPOSIT` transaction.
5. Store exact success body and commit.

### Withdrawal and bet

1. Validate/canonicalize and claim idempotency.
2. Resolve player and wallet.
3. Conditional atomic decrement. If no row updates, store `INSUFFICIENT_BALANCE` and commit no ledger.
4. Insert `WITHDRAWAL` or `BET`; bet metadata includes `gameId`.
5. Store exact success body and commit.

### Win

```mermaid
sequenceDiagram
  participant S as WalletService
  participant D as PostgreSQL
  S->>D: BEGIN + claim idempotency
  S->>D: SELECT referenced BET FOR UPDATE
  alt missing, wrong type, player, or currency
    S->>D: store BET_NOT_FOUND; COMMIT
  else valid bet
    S->>D: check existing WIN(referenceId)
    alt already settled
      S->>D: store BET_ALREADY_SETTLED; COMMIT
    else unsettled
      S->>D: atomic wallet increment
      S->>D: insert WIN(referenceId=bet.id)
      S->>D: store response; COMMIT
    end
  end
```

The partial unique index remains the backstop if an application check regresses.

### Transaction history

1. Validate query.
2. Resolve player first to preserve `PLAYER_NOT_FOUND`; then resolve currency wallet.
3. In a short read transaction, count and fetch the page using identical filters.
4. Order by `createdAt DESC, id DESC`; map decimals/dates to contract strings.
5. Return empty list for an out-of-range page and `totalPages = ceil(total / limit)`.

At this assignment scale, count+offset pagination is appropriate because README mandates page/limit.
Cursor pagination and approximate counts are production-scale alternatives.

## Error Mapping

| Condition                                         | HTTP | Code                       |
| ------------------------------------------------- | ---: | -------------------------- |
| Missing/wrong API key                             |  401 | `UNAUTHORIZED`             |
| Invalid DTO/query/money/key shape                 |  400 | `VALIDATION_ERROR`         |
| Missing idempotency header                        |  400 | `IDEMPOTENCY_KEY_REQUIRED` |
| Insufficient withdrawal/bet/credit reversal funds |  400 | `INSUFFICIENT_BALANCE`     |
| Invalid bet scope/reference                       |  404 | `BET_NOT_FOUND`            |
| Existing win                                      |  400 | `BET_ALREADY_SETTLED`      |
| Unknown player                                    |  404 | `PLAYER_NOT_FOUND`         |
| Missing currency wallet                           |  404 | `WALLET_NOT_FOUND`         |
| Key reused with different request                 |  409 | `IDEMPOTENCY_KEY_CONFLICT` |
| Bounded transient/ambiguous DB failure            |  503 | `TEMPORARY_UNAVAILABLE`    |

The exception filter normalizes unexpected framework/Prisma errors without exposing SQL, stack
traces, request bodies, API keys, or idempotency keys.

## Testing Strategy

### Test-first rule

Every stage starts with a failing test, then the smallest code to pass, then cleanup. Schema constraint
tests precede service use-case implementation. Existing stub tests must be updated only when the first
implemented endpoint intentionally changes `501` behavior.

### Test layers

| Layer        | Focus                                                                    | Dependency                     |
| ------------ | ------------------------------------------------------------------------ | ------------------------------ |
| Unit         | Money validator/canonicalization, response mapping, domain error mapping | No DB                          |
| Contract/E2E | Status, headers, body, guard, ValidationPipe, pagination shape           | Full Nest app + PostgreSQL     |
| Integration  | Transaction atomicity, constraints, idempotency, settlement              | Real PostgreSQL                |
| Concurrency  | Cross-request/cross-instance invariants                                  | Two Nest apps + one PostgreSQL |

### Required integration matrix

- All four mutation successes and exact decimal strings.
- Amount zero, negative, over-precision, overflow, non-number, empty currency/reference.
- Player and wallet absence; API-key and idempotency-header behavior.
- Withdrawal and bet exact-balance success and one-cent-short failure.
- Sequential replay, concurrent replay, changed-payload conflict, and deterministic-error replay after
  later balance change.
- Win missing/wrong-type/wrong-player/wrong-currency/already-settled cases.
- Page defaults, bounds, empty/out-of-range page, currency isolation, tied timestamp ordering.
- Failure injected between wallet update and ledger/response finalization proves total rollback.
- Reconciliation after every mutation series.

### Concurrency suite

Use committed per-test fixtures and unique key prefixes. Construct all request promises before
awaiting `Promise.allSettled`. Never assert which request wins.

1. **Two-request overspend**: `150.00`, two `100.00` debits -> statuses `[200, 400]`, balance `50.00`,
   one ledger row.
2. **Burst boundary**: `100.00`, twenty `10.00` debits -> ten successes, ten failures, balance `0.00`,
   ten rows; repeat ten isolated times.
3. **Duplicate burst**: twenty identical same-key deposits -> all replay the same transaction ID/body,
   one credit and one idempotency record.
4. **Changed-payload race**: same key with two amounts -> exactly one identity wins; loser is `409`;
   one effect.
5. **Settlement burst**: twenty keys for one bet -> one win, nineteen `BET_ALREADY_SETTLED`.
6. **Credit burst**: all deposits succeed with exact sum; detects lost increments.
7. **Mixed/reconciliation**: final stored balance equals opening plus durable deltas.
8. **Different wallets**: operations do not share correctness locks.

For the primary distributed-safety proof, create two independent Nest applications/Prisma pools that
share the test database. A test-only global interceptor holds matching requests at a barrier until all
arrive, then releases them together. This ensures real overlap without arbitrary sleeps and catches a
solution that depends only on an in-memory mutex. Keep the barrier only in `tests/helpers/`.

### Isolation and cleanup

- Use a dedicated test database; run migrations before tests.
- Run database integration files in one Jest worker, while requests inside each test remain concurrent.
- Do not wrap E2E fixtures in an outer transaction invisible to API connections.
- Create a unique player/wallet per test and delete its children after all requests settle.
- Await `app.close()` for both applications and disconnect probe clients.
- Remove routine `--forceExit`; keep `--detectOpenHandles` as an opt-in diagnostic, not the normal
  success mechanism.

## Observability and Security

- Log operation, player ID, transaction ID when committed, outcome code, duration, and retry category.
- Hash or omit the idempotency key; never log API keys or complete request/response bodies.
- Record metrics in the design document rather than adding a metrics stack: operation outcomes,
  insufficient-balance count, idempotent replay/conflict count, transaction duration, DB retry/timeout,
  and cache hit/miss if bonus.
- Parameterize all raw SQL with Prisma tagged templates.
- Keep API auth as provided; player authorization beyond one shared assignment API key is out of scope.

## Implementation Stages and Checkpoints

Implementation is for a later explicit phase.

### Stage 0 - Baseline and failing contracts

- Preserve health/authentication behavior.
- Add test helpers and failing endpoint/validation tests.
- **Checkpoint**: New tests fail for `NOT_IMPLEMENTED`, existing baseline remains understood.

### Stage 1 - Persistence invariants

- Add idempotency model, relations, SQL checks/indexes, migration, generated client.
- Add direct constraint/invariant integration tests.
- **Checkpoint**: Database rejects negative balance, non-positive ledger amount, duplicate key, and
  duplicate win reference.

### Stage 2 - Application foundation

- Add domain outcomes/errors, exception filter, header/money validation, thin controller injection,
  and short transaction helper.
- **Checkpoint**: Validation and exact error-envelope tests pass; no financial endpoint implemented
  through controller logic.

### Stage 3 - Deposit, withdrawal, and bet vertical slices

- Implement each test-first with idempotency and ledger atomicity.
- **Checkpoint**: success, insufficient funds, exact-balance, replay/conflict, and injected rollback
  tests pass.

### Stage 4 - Win settlement

- Add bet lock/scope checks and one-win backstop.
- **Checkpoint**: sequential and concurrent settlement matrices pass.

### Stage 5 - History and contract completion

- Add deterministic pagination and serialization.
- Replace obsolete stub assertions and complete contract matrix.
- **Checkpoint**: all five endpoints and README error formats pass.

### Stage 6 - Concurrency and reconciliation gate

- Run the two-instance barrier suite, ten burst repetitions, duplicate and settlement races.
- Remove leaked handles/forced exit dependency.
- **Checkpoint**: exact success counts, no negative balances, one effect per key/bet, and ledger/balance
  reconciliation all pass. This gate blocks bonuses.

### Stage 7 - Core documentation and handoff

- Update README setup/decisions, validate quickstart, write concise `DESIGN.md` if selected.
- Run `npm run build` and `npm test` from clean DB setup.
- **Checkpoint**: all required acceptance mapping rows are green.

### Stage 8 - Optional bonuses, one at a time

Rollback -> design doc -> rate limit -> Redis cache is the recommended order by demonstrable value.
Each has an independent feature flag/configuration and tests. Stop on any core regression.

## Bonus Implementation Plan

### Compensating rollback endpoint

1. Require/canonicalize idempotency and lock the original transaction.
2. Validate player/wallet ownership, supported original type, no dependent active win where reversing
   the bet would be incoherent, and no existing rollback.
3. For original debits, atomically credit. For original credits, conditionally debit and reject if
   current funds are insufficient.
4. Insert one completed `ROLLBACK` referencing the original and store the response atomically.
5. Never update original amount/type/status or delete it.

Tests: each reversible type, already rolled back, wrong player, nonexistent original, concurrent
rollbacks, insufficient deposit/win reversal, idempotent replay, and original immutability.

### Design document

Create `DESIGN.md` from the accepted plan: invariants, architecture, transaction boundary, idempotency,
choice matrix, failure handling, observability, limitations, and 10x/100x changes. This is low-risk and
high signal, so it follows rollback or may be done first if time is nearly exhausted.

### Rate limiting

Use Redis atomic counters for a documented per-player plus IP fixed/sliding window. Exact completed
idempotent replay is checked before consuming quota; new operations are limited. Return `429
RATE_LIMITED` with `Retry-After`. Fail open on Redis outage for assignment availability and log it;
production policy may fail closed for abuse-sensitive operations.

Tests: below/at/above limit, independent players, window reset, Redis outage, and completed replay
under exhausted quota.

### Redis balance caching

The required API has no balance-read endpoint, so caching is unjustified unless a small bonus
`GET /players/:id/wallet/balance?currency=SC` contract is explicitly added. If selected:

- cache-aside key `wallet:balance:v1:{playerId}:{currency}` with short TTL;
- read DB on miss and populate the fixed string balance;
- invalidate after a committed write, never inside the DB transaction;
- on Redis failure/malformed data, read PostgreSQL;
- never use cache for conditional debit or mutation response truth.

Tests: hit/miss, invalidation after all mutation types, stale entry fallback/refresh, Redis unavailable,
and core correctness with Redis stopped. At higher scale, use an outbox/CDC invalidation stream and
reconciliation rather than dual-writing DB and Redis.

## Scale Evolution

### At 10x assignment load

- Tune Prisma/PostgreSQL pool sizes against instance count and DB connection budget.
- Add structured metrics/tracing and lock/transaction latency alerts.
- Add idempotency retention/pruning with explicit tenant scope and replay window.
- Consider cursor pagination for deep history while retaining page API compatibility.
- Add cache-aside balance reads only after measurement.

### At 100x / real-money scope

- Move to balanced double-entry accounts and immutable entries; retain wallet balance snapshots with
  versioned reconciliation.
- Partition ledger/history by wallet/tenant/time; use read replicas only for lag-tolerant history.
- Route a wallet consistently to reduce hot-row contention, while PostgreSQL constraints remain the
  final authority.
- Introduce outbox/event streaming for cache invalidation, audit, and downstream consumers.
- Define pending/posted/available balances, holds, reversals/chargebacks, regulatory audit, backup and
  disaster recovery.
- Evaluate ledger-specialized storage only after measuring PostgreSQL limits; do not weaken
  idempotency or conservation guarantees during migration.

## Risks and Mitigations

| Risk                                                   | Mitigation / evidence                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Duplicate claim race surfaces raw unique error         | Catch typed `P2002`, read winner outside aborted tx, replay/conflict test     |
| Wallet updated before idempotency claim                | Fixed operation order; changed-payload/duplicate race tests                   |
| Domain error throw rolls back replay record            | Typed returned outcome commits `REJECTED` result                              |
| Client timeout after commit is ambiguous               | Same-key retry queries durable response before returning transient error      |
| Prisma raw SQL injection                               | Tagged templates only; identifiers are constant                               |
| `READ COMMITTED` used for a future multi-row invariant | Explicit decision boundary; promote that use case to serializable/retry       |
| Deadlock from relationship locks                       | Fixed idempotency -> referenced transaction -> wallet order                   |
| Decimal precision lost at JSON boundary                | max-two-decimal validation, string conversion, DB Decimal, string response    |
| Concurrency test passes sequentially                   | Two app instances plus test-only arrival barrier; no sequential awaits        |
| Shared test DB flakes                                  | Unique fixtures, one integration worker, complete awaited cleanup             |
| Redis becomes accidental authority                     | Bonus interface only serves reads/counters; core suite passes with Redis down |
| Bonuses consume core time                              | Stage 6 core gate and independently optional Stage 8                          |

## Project Structure

### Documentation (this feature)

```text
specs/001-player-wallet-service/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── openapi.yaml
├── checklists/
│   ├── requirements.md
│   └── wallet-readiness.md
└── tasks.md
```

Standalone reviewer plan: `docs/wallet-plan.md`.

### Planned source/test changes

```text
prisma/
├── schema.prisma
└── migrations/<timestamp>_wallet_invariants/migration.sql

src/wallet/
├── dto/
│   ├── amount validators and existing request DTOs
│   └── idempotency-key.pipe.ts
├── wallet.controller.ts
├── wallet.service.ts
├── wallet.errors.ts
├── wallet-exception.filter.ts
├── wallet.types.ts
└── wallet.module.ts

tests/
├── helpers/
│   ├── test-app.ts
│   ├── test-db.ts
│   └── concurrency-barrier.interceptor.ts
├── health.test.ts
├── wallet.contract.test.ts
├── wallet.integration.test.ts
└── wallet.concurrency.test.ts
```

**Structure Decision**: Preserve the existing feature-first NestJS layout. Add only focused wallet
files and shared test helpers. Do not introduce generic repository, command bus, or microservice
layers.

## Complexity Tracking

No constitution violations. The dedicated idempotency table, one exception filter, and test-only
concurrency barrier each directly satisfy a pass/fail financial correctness requirement; they are not
speculative abstractions.
