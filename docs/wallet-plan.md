# Player Wallet Service — Senior Implementation Plan

**Status**: Planning only; no application code has been implemented.

**Date**: 2026-07-15

This is the standalone reviewer plan. The complete Spec Kit source artifacts are:

- [Specification](../specs/001-player-wallet-service/spec.md)
- [Technical plan](../specs/001-player-wallet-service/plan.md)
- [Research](../specs/001-player-wallet-service/research.md)
- [Data model](../specs/001-player-wallet-service/data-model.md)
- [OpenAPI contract](../specs/001-player-wallet-service/contracts/openapi.yaml)
- [Validation quickstart](../specs/001-player-wallet-service/quickstart.md)
- [Tasks](../specs/001-player-wallet-service/tasks.md)

## Executive Decision

Use PostgreSQL as the sole financial authority. Model `Transaction` as an append-only per-wallet
ledger and `Wallet.balance` as its efficient current projection. For every mutation, claim the
idempotency key, update one wallet atomically, append the ledger entry, and persist the exact HTTP
result in one short Prisma transaction.

For debits, the critical statement is:

```sql
UPDATE "Wallet"
SET "balance" = "balance" - $amount
WHERE "id" = $wallet_id AND "balance" >= $amount
RETURNING "balance";
```

Under PostgreSQL `READ COMMITTED`, a competing updater waits and then re-evaluates the predicate on
the latest committed balance. Therefore only affordable debits succeed. A database
`CHECK (balance >= 0)` is the backstop. This is simpler and more targeted than making every operation
serializable; serializable plus bounded full-transaction retry is reserved for future cross-wallet or
predicate-based invariants.

## Requirements Inventory

### Pass/fail core

- `POST /players/:id/wallet/deposit` credits an existing currency wallet.
- `POST /players/:id/wallet/withdraw` debits or returns `INSUFFICIENT_BALANCE`.
- `POST /players/:id/wallet/bet` debits and retains `gameId`.
- `POST /players/:id/wallet/win` credits one valid bet at most once.
- `GET /players/:id/wallet/transactions` returns stable currency-filtered page/limit history.
- Every mutation requires an idempotency key; identical retries replay the original result.
- Same-key changed requests are rejected without an effect.
- Simultaneous requests to one wallet cannot lose updates or overspend.
- Balance never becomes negative and every committed balance change has one durable ledger entry.
- Wallet routes preserve the API-key guard and all errors use `{ error, message }`.
- Unit/integration tests include a real concurrency proof.

### Repository baseline

- All wallet controller methods are `501` stubs; there is no `WalletService`.
- Existing DTOs do not enforce two-decimal precision or idempotency-key shape.
- Prisma already provides Player -> Wallet -> Transaction with `DECIMAL(18,2)` and wallet uniqueness.
- The schema does not store an original idempotent response or enforce balance, amount, history, and
  settlement invariants at the database boundary.
- Existing tests cover health, API-key behavior, and stub routing only.
- PostgreSQL 16 and optional Redis 7 are available in Docker Compose.

### Clarified behavior

- Missing mutations require `400 IDEMPOTENCY_KEY_REQUIRED`; maximum key length is 255.
- Key identity includes operation, player, currency, and canonical validated body. Changed reuse is
  `409 IDEMPOTENCY_KEY_CONFLICT`.
- Deterministic executed 4xx outcomes are stored and replayed; auth/validation/transient failures with
  no effect are not.
- Amounts are positive, at most two decimals, fit `DECIMAL(18,2)`, and serialize as fixed strings.
- Wallet currency is exact/case-sensitive; missing wallets are not created implicitly.
- One bet has at most one win; wrong player/currency/type is `BET_NOT_FOUND`.
- History order is `createdAt DESC, id DESC`; out-of-range pages are empty with correct totals.
- Rollback, cache, rate limiting, and design doc are bonus-only.

## External Research Summary

### Ledger and wallet correctness

Modern Treasury's ledger documentation treats posted entries as immutable, uses reversing
transactions instead of edits, and requires balances to remain explainable from entries. Its current
wallet guidance recommends atomic ledger/balance updates and reconciliation of any cached projection.
For this assignment, that supports an immutable single-wallet ledger plus balance projection; a full
double-entry chart of accounts is documented production evolution rather than immediate code.

- [Ledger guarantees](https://docs.moderntreasury.com/ledgers/docs/ledgers-guarantees)
- [Transaction status, immutability, and reversal](https://docs.moderntreasury.com/ledgers/docs/transaction-status-and-balances)
- [Wallet balances, atomicity, caching, and reconciliation](https://www.moderntreasury.com/journal/fintech-eng-challenges-part-i-different-balance-types-in-a-wallet)

### PostgreSQL concurrency

PostgreSQL documents that `READ COMMITTED` is its default; a concurrent `UPDATE` waits for the first
updater, then re-evaluates its `WHERE` condition against the updated row. Row locks last until
transaction end. Checks enforce single-row invariants, and partial unique indexes enforce uniqueness
for a qualifying subset such as completed wins.

- [Transaction isolation and conditional-update recheck](https://www.postgresql.org/docs/current/transaction-iso.html)
- [Explicit and row-level locks](https://www.postgresql.org/docs/current/explicit-locking.html)
- [`UPDATE ... RETURNING`](https://www.postgresql.org/docs/current/sql-update.html)
- [Check, unique, and partial-index constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)

### Prisma behavior

Prisma supports short interactive transactions, explicit isolation/max-wait/timeout settings, raw SQL
inside a transaction, safe tagged-template parameters, and typed errors. `P2002` identifies a unique
claim race; `P2034` is retryable for serializable/write-conflict cases. Work in `Promise.all` inside a
single Prisma transaction still runs on one connection and is not a valid concurrency test.

- [Transactions, isolation, retries, and `Promise.all`](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)
- [Safe raw SQL in transactions](https://www.prisma.io/docs/orm/prisma-client/using-raw-sql/raw-queries)
- [Prisma error codes](https://www.prisma.io/docs/orm/reference/error-reference)

### Idempotency

Stripe's API documentation stores and replays the original status/body, compares parameters to reject
changed reuse, and recommends high-entropy keys up to 255 characters. A dedicated idempotency table is
needed because a nullable key on a financial transaction cannot replay errors or the exact original
response.

- [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Stripe idempotency errors](https://docs.stripe.com/error-handling#idempotency-errors)

### NestJS concurrency testing

Nest's official testing utilities build a full application and integrate with Supertest. Jest requires
all asynchronous work to be returned or awaited. Financial concurrency tests must use independent
HTTP requests and real PostgreSQL, not mocks or multiple promises inside one database transaction.

- [NestJS testing](https://docs.nestjs.com/fundamentals/testing)
- [Jest asynchronous tests](https://jestjs.io/docs/asynchronous)
- [Prisma integration testing](https://www.prisma.io/docs/orm/prisma-client/testing/integration-testing)

## Architecture

```mermaid
flowchart LR
  Client[Game platform] --> LB[Load balancer]
  LB --> A[NestJS instance A]
  LB --> B[NestJS instance B]
  A --> Guard[API key + validation]
  B --> Guard
  Guard --> Controller[Thin WalletController]
  Controller --> Service[WalletService use cases]
  Service --> Prisma[PrismaService]
  Prisma --> DB[(PostgreSQL\nsource of truth)]
  Service -. optional derived reads/counters .-> Redis[(Redis)]
  Service -. typed outcomes .-> Filter[Wallet exception filter]
```

Keep the existing feature-first NestJS layout. Add a focused service, domain error/result types, one
exception filter, header/money validation, migration, and test helpers. Do not add a generic repository,
command bus, microservices, or Redis locking.

## Data Model Decisions

```mermaid
erDiagram
  Player ||--o{ Wallet : owns
  Wallet ||--o{ Transaction : has
  IdempotencyRecord ||--o| Transaction : produces
```

### Wallet

- Existing unique `(playerId, currency)` remains identity.
- `balance DECIMAL(18,2)` remains current projection.
- Add named `CHECK (balance >= 0)`.

### Transaction

- Immutable positive amount; type defines credit/debit sign.
- `BET.metadata.gameId` retains game identity.
- `WIN.referenceId` points to the bet; bonus `ROLLBACK.referenceId` points to original.
- Required unique idempotency relation for new financial entries.
- Add `CHECK (amount > 0)` and `(walletId, createdAt DESC, id DESC)` history index.
- Add partial unique completed-win index on `referenceId`; add rollback equivalent only with bonus.

### IdempotencyRecord

- `key VARCHAR(255)` primary/unique assignment key.
- Operation, player, currency, canonical SHA-256 request hash.
- Internal status plus exact HTTP status and JSON body.
- Optional one-to-one resulting transaction, created/completed timestamps.
- The row is claimed before the wallet is touched and finalized before the same DB commit.

## Transaction and Flow Diagrams

### First mutation

```mermaid
sequenceDiagram
  participant C as Client
  participant S as WalletService
  participant D as PostgreSQL
  C->>S: validated POST + idempotency key
  S->>D: BEGIN READ COMMITTED
  S->>D: claim unique key
  S->>D: atomic wallet update
  alt accepted
    S->>D: append immutable transaction
    S->>D: store 200 response
  else deterministic rejection
    S->>D: store 4xx response; no ledger effect
  end
  S->>D: COMMIT
  S-->>C: stored status/body
```

### Concurrent overspend

```mermaid
sequenceDiagram
  participant A as Debit A
  participant B as Debit B
  participant D as Wallet row: 150
  A->>D: UPDATE where balance >= 100
  D-->>A: new balance 50; lock held
  B->>D: UPDATE where balance >= 100
  Note over B,D: waits
  A->>D: ledger + response + COMMIT
  Note over B,D: predicate rechecked on 50
  D-->>B: zero rows; insufficient balance
```

### Duplicate key

```mermaid
flowchart TD
  V[Validated request] --> C[Try unique claim]
  C -->|won| E[Execute once and commit result]
  C -->|P2002 after winner commit| R[Read winner]
  R --> H{Same identity/hash?}
  H -->|yes| P[Replay exact status/body]
  H -->|no| X[409 conflict; no effect]
  C -->|winner rolled back| T[Retry claim within bound]
```

### Win settlement

Claim key -> lock referenced bet -> validate same wallet/currency/type -> check existing win -> atomic
credit -> insert referenced win -> store response -> commit. The partial unique index is the final
backstop. All referenced operations use lock order: idempotency, referenced transaction, wallet.

## Concurrency Choice and Tradeoffs

| Approach                  | Decision                         | Reason                                                            |
| ------------------------- | -------------------------------- | ----------------------------------------------------------------- |
| Read then write           | Reject                           | Allows lost updates and overspend.                                |
| In-memory mutex           | Reject                           | Fails with multiple API instances.                                |
| Redis lock                | Reject for core                  | Lease/fencing/failure complexity; DB still needs invariants.      |
| Atomic conditional update | Choose for debit                 | One statement is the balance linearization point.                 |
| Row lock                  | Choose for referenced settlement | Serializes the bet relationship check before credit.              |
| Optimistic version/CAS    | Defer                            | Adds retries without benefit for one hot row that must serialize. |
| Serializable              | Defer to multi-row invariants    | Strong, but expected abort/retry overhead is unnecessary here.    |
| Advisory lock             | Reject                           | Existing rows already supply safer scoped locks.                  |

Transactions are database-only, short, and bounded. A transient or ambiguous DB failure returns `503
TEMPORARY_UNAVAILABLE` with no assumed result; a same-key retry first checks for a durable completion.

## Idempotency Rules

1. Authenticate and validate before endpoint execution.
2. Normalize amount to two decimals and canonicalize ordered operation fields.
3. Claim the database key before any wallet write.
4. Exact duplicate: replay the stored status and JSON, including generated IDs and balance.
5. Different identity/hash: `409 IDEMPOTENCY_KEY_CONFLICT`.
6. Store deterministic executed outcomes such as insufficient funds and already-settled.
7. Do not store authentication/validation failures or transient infrastructure failures with no effect.
8. Retain indefinitely for assignment; production adds tenant scope and retention policy.

## Implementation Stages and Checkpoints

1. **Baseline/TDD harness** — add failing contracts and real-DB helpers; existing health/auth remains.
2. **Persistence invariants** — schema/migration/tests for balance, amount, key, history, settlement.
3. **Application foundation** — validation, typed outcomes, filter, service injection, transaction helper.
4. **Deposit/withdraw/bet slices** — each with success, failure, replay, conflict, rollback-on-error tests.
5. **Win slice** — reference scope, lock, unique backstop, sequential/concurrent settlement.
6. **History slice** — exact filters, stable order, count/page metadata, string serialization.
7. **Concurrency gate** — two Nest instances, shared PostgreSQL, arrival barrier, exact invariant bursts.
8. **Core handoff** — clean DB setup, build/test, README/design documentation.
9. **Optional bonuses** — one independent bonus at a time; stop on core regression.

Core checkpoint order is strict. No bonus begins until all five routes, idempotency, reconciliation,
and concurrency gates pass.

## Testing Plan

### Core matrix

- Success and complete response shape for deposit, withdrawal, bet, and win.
- Exact-balance debit succeeds; one-cent-short debit fails without any side effect.
- Amount boundary/precision/overflow, missing fields, query defaults and limits.
- Missing player/wallet/bet, wrong bet type/player/currency, already settled.
- Sequential replay, concurrent replay, changed-body conflict, and stored error replay.
- Failure injected after wallet update proves wallet/ledger/idempotency rollback.
- Stable history pages with tied timestamps, no overlap, correct totals.

### Concurrency proof

Run two independent Nest application instances and Prisma pools against one PostgreSQL test database.
A test-only interceptor barrier releases matching HTTP requests together. Requests are built before
one `Promise.allSettled`; test assertions use status multisets, not completion order.

- `150.00`, two `100.00` debits -> one success, one insufficient, `50.00`, one row.
- `100.00`, twenty `10.00` debits -> ten success, ten insufficient, `0.00`, ten rows; repeat ten times.
- Twenty identical same-key deposits -> one transaction/idempotency record; same response for all.
- Same key with two payloads -> one payload wins; changed request is `409`; one effect.
- Twenty wins for one bet -> one credit/win, nineteen already-settled errors.
- Concurrent deposits -> all increments retained exactly.
- After every burst, stored balance equals opening balance plus ledger credits minus ledger debits.

Use a dedicated test DB and one integration worker, but preserve concurrency inside each test. Create
unique fixtures, await every request, close both apps/clients, and remove normal dependence on
`--forceExit`.

## Bonus Plan

### Rollback endpoint

Create one idempotent compensating entry; never mutate/delete original. Lock original, validate scope
and reversibility, prevent a second rollback with a unique index, then apply the opposite delta. A
credit reversal is a debit and must not overdraw. Reject incoherent dependent reversals, such as a bet
that already has a win, rather than automatically cascading.

### Redis caching

No required endpoint reads a balance independently, so caching is only useful with an explicit bonus
balance-read endpoint. If added, use cache-aside, short TTL, DB fallback, and after-commit invalidation.
Writes and debit authorization never consult Redis. Core tests must pass with Redis stopped.

### Rate limiting

Use Redis atomic per-player/IP counters with documented limit/window. Replay a completed exact
idempotency result before consuming new-operation quota. Return `429` plus `Retry-After`; fail open on
Redis outage for assignment availability and log the degradation.

### Design document

Create `DESIGN.md` explaining invariants, architecture, concurrency/idempotency decisions, alternatives,
failure recovery, observability, known limits, and 10x/100x evolution.

## Acceptance Criteria Mapping

| README requirement                      | Spec acceptance / requirement   | Planned implementation evidence                        |
| --------------------------------------- | ------------------------------- | ------------------------------------------------------ |
| Deposit works                           | US1/AC1, FR-008..010            | Deposit contract/integration/reconciliation tests      |
| Withdraw works and rejects insufficient | US1/AC2, AC4; FR-011            | Exact-boundary and rollback tests                      |
| Bet works                               | US1/AC3; FR-014                 | Bet response, balance, metadata tests                  |
| Win links to bet                        | US3/AC1..4; FR-015..017         | Scope, one-win constraint, concurrent wins             |
| Paginated history                       | US4/AC1..5; FR-018..021         | Defaults, bounds, stable order, totals tests           |
| Idempotency returns original result     | US2/AC1..2; FR-003..007, FR-024 | Same/different payload sequential and concurrent tests |
| Concurrent requests stay correct        | US2/AC3..5; FR-012..013, FR-026 | Two-app barrier suite and ten repetitions              |
| Balance never negative                  | US1/AC4..5; FR-011..013         | Conditional debit, DB check, reconciliation            |
| Tests include concurrency               | FR-025..026; SC-002..006        | Real PostgreSQL Jest/Supertest suite                   |
| API-key protection                      | US5/AC1; FR-002                 | Existing guard regression tests                        |
| Error envelope                          | US5/AC2..4; FR-022..023         | Contract matrix and exception-filter tests             |
| Redis bonus                             | US6/AC2; FR-028                 | Cache hit/miss/invalidation/outage tests               |
| Rollback bonus                          | US6/AC1; FR-027                 | Compensation, idempotency, concurrency tests           |
| Rate-limit bonus                        | US6/AC3; FR-029                 | Threshold/replay/outage tests                          |
| Design-doc bonus                        | US6/AC4; FR-030                 | `DESIGN.md` review checklist                           |

## Definition of Ready for Implementation

- Constitution, spec, research, technical plan, data model, contract, quickstart, checklist, and tasks
  exist and agree.
- No unresolved correctness ambiguity or critical analysis finding remains.
- Every core behavior maps to at least one test-first task and checkpoint.
- Implementation has not started; the next explicit phase is `$speckit-implement` after approval.
