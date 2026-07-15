# Player Wallet Service Design

## Overview

This service is a concurrency-safe wallet API for fictional `SC` and `GC` coins. It supports
deposits, withdrawals, bets, wins, transaction history, and the optional balance, rollback,
rate-limiting, and caching features. PostgreSQL is the financial source of truth; Redis is an
optional, derived optimization and never participates in financial authorization.

The implementation was developed with **GitHub Spec Kit** using a spec-driven workflow: requirements
were specified and clarified before the architecture was planned, decomposed into test-first tasks,
implemented, analyzed for consistency, and converged against the original requirements.

The initial design trail is available in
[`specs/001-player-wallet-service/`](specs/001-player-wallet-service/):

- [`spec.md`](specs/001-player-wallet-service/spec.md) defines user stories, invariants, edge cases,
  and acceptance criteria.
- [`plan.md`](specs/001-player-wallet-service/plan.md) records architecture, data, concurrency,
  idempotency, and testing decisions.
- [`tasks.md`](specs/001-player-wallet-service/tasks.md) provides the test-first implementation
  sequence and requirement traceability.
- [`research.md`](specs/001-player-wallet-service/research.md) documents the primary-source research
  behind the database and framework choices.

The behavior-preserving readability refactor is documented separately in
[`specs/004-simplify-wallet-service/`](specs/004-simplify-wallet-service/). Its
[`plan.md`](specs/004-simplify-wallet-service/plan.md) defines the current service ownership, and
[`implementation.md`](specs/004-simplify-wallet-service/implementation.md) records the unchanged
atomic-core hashes and the complete verification results.

## Naming vocabulary

- **Command** means a business request that can change state (`DepositCommand`, `BetCommand`).
  **Query** means a read. This follows established
  [CQRS terminology](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs) and keeps
  the write side symmetric with `WalletQueryService`.
- **Mutation** remains useful in general prose, but it is not used as the primary code abstraction.
  It has a precise protocol-level meaning in the
  [GraphQL specification](https://spec.graphql.org/September2025/#sec-Operations), while this API is
  HTTP/REST.
- **Rollback** is retained in the public route and persisted enum for contract compatibility. The
  implemented financial behavior is a **reversal** or **compensation**: a new ledger entry reverses
  the effect of an immutable original. SQL `ROLLBACK`, by contrast, discards uncommitted updates as
  defined by [PostgreSQL](https://www.postgresql.org/docs/current/sql-rollback.html).
- **Idempotency key**, **request fingerprint**, and **replay** follow the terminology in the expired
  IETF working-group
  [Idempotency-Key draft](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header).
  It is useful industry guidance, not a published RFC. `WalletCommandProcessor.process` expresses
  the caller's intent; claim-versus-replay remains an internal processing decision.

## Goals and invariants

The design prioritizes financial correctness under retries, races, multiple service instances, and
partial infrastructure failure. It preserves these invariants:

1. A wallet balance is never negative at commit.
2. Every successful command changes the balance and appends exactly one immutable ledger row in the
   same database transaction.
3. Stored balance reconciles to the documented opening balance plus completed ledger deltas.
4. One canonical idempotency key stores and replays one exact command result.
5. A bet has at most one completed win, and an original transaction has at most one completed
   rollback.
6. Rollback is compensating history; it never edits or deletes the original entry.
7. Redis failure may reduce performance or abuse protection, but cannot weaken financial correctness.

## System architecture

```mermaid
flowchart LR
  C[Game platform client] --> LB[Load balancer]
  LB --> A1[NestJS instance A]
  LB --> A2[NestJS instance B]

  subgraph API[Wallet feature in each instance]
    G[API-key guard and validation]
    WC[WalletController]
    HP[WalletHttpResponseMapper]
    WS[WalletCommandService]
    WQ[WalletQueryService]
    MC[WalletCommandCoordinator]
    IE[WalletCommandProcessor]
    EF[WalletExceptionFilter]
    G --> WC
    WC -->|commands| WS --> MC --> IE
    WC -->|queries| WQ
    WC --> HP
    EF --> HP
    WS -. command results .-> WC
    WQ -. query results .-> WC
  end

  A1 --> G
  A2 --> G
  WS --> WR[WalletRepository port]
  WQ --> WR
  PA[PrismaWalletRepository] --> WR
  PA --> P[PrismaService]
  IE --> PA
  IE --> P
  P --> DB[(PostgreSQL<br/>wallet, ledger, idempotency)]
  WQ -. balance reads .-> R[(Redis<br/>cache)]
  MC -. post-command invalidation .-> R
  IE -. request counters .-> R
```

### Responsibilities

| Component                  | Responsibility                                                                                        | Does not own                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `WalletController`         | Extract validated HTTP inputs and delegate commands and queries to their focused services             | Balances, transactions, or persistence rules      |
| `WalletHttpResponseMapper` | Map command/query results and domain errors to HTTP status, body, and headers in both directions      | Wallet or persistence decisions                   |
| DTOs and pipes             | Validate shapes, money bounds, query values, and idempotency headers                                  | Domain or database decisions                      |
| `WalletCommandService`     | Command entry points, financial eligibility, balance effects, ledger rules, and rollback compensation | Transaction lifecycle, query caching, or HTTP     |
| `WalletCommandCoordinator` | Request identity, wallet resolution, command orchestration, recovery, and post-success invalidation   | Financial rules, SQL, locks, or transaction setup |
| `WalletQueryService`       | Transaction history and cache-aside balance reads                                                     | Commands, idempotency, or financial authorization |
| `WalletCommandProcessor`   | Durable claim/replay, bounded DB transaction, rate-limit ordering, and command logs                   | Wallet-specific calculations                      |
| `WalletExceptionFilter`    | Delegate known errors to the response mapper and redact unexpected infrastructure failures            | Business decisions                                |
| PostgreSQL                 | Atomicity, conditional debits, row serialization, constraints, and exact stored command results       | Authentication and request validation             |
| Redis adapters             | Short-lived balance cache and per-player/IP counters                                                  | Debit authorization, ledger state, or locks       |

The controller remains thin. Wallet use cases depend on the application-owned `WalletRepository`
port, while `PrismaWalletRepository` contains ORM queries, PostgreSQL-specific SQL, row shapes, and
known database-conflict translation. This focused boundary became worthwhile once wallet persistence
included conditional writes, locks, pagination, settlement checks, and compensating transactions; it
is intentionally not a generic CRUD repository.

```mermaid
flowchart LR
  HTTP[WalletController] --> COMMANDS[WalletCommandService]
  HTTP --> QUERIES[WalletQueryService]
  HTTP --> MAPPER[WalletHttpResponseMapper]
  COMMANDS --> COORDINATOR[WalletCommandCoordinator]
  COORDINATOR --> IDEM[WalletCommandProcessor]
  COMMANDS --> PORT[WalletRepository port]
  QUERIES --> PORT
  IDEM --> PRISMA[PrismaWalletRepository]
  PRISMA -. implements .-> PORT
  PRISMA --> DB[(PostgreSQL)]
```

`WalletCommandCoordinator` prepares canonical request identity, submits the command for processing,
resolves the player and wallet through the transaction-scoped repository, translates the established
conflict/recovery paths, and invalidates the derived balance cache only after a successful command result.
It does not start database transactions or implement financial rules.

The command processor owns the Prisma interactive transaction because the durable claim,
wallet effect, ledger entry, and stored command result must commit together. It supplies the coordinator's
handler callback with a transaction-scoped repository, and `WalletCommandService` applies its named financial
operation against that port without receiving `Prisma.TransactionClient`. `WalletQueryService` uses
the same application-owned repository port for history and PostgreSQL balance fallback.

The command and query services return distinct transport-independent `WalletCommandResult` and
`WalletQueryResult` unions. Domain errors do not contain HTTP status codes. `WalletHttpResponseMapper`
is the single mapping between application results and HTTP status, body, and headers. The command
processor uses that mapper only at its
outer persistence boundary to remain compatible with the existing `httpStatus` and `responseBody`
columns and to replay the exact public contract; those legacy storage details do not flow back into
application code.

### Error ownership

- DTOs and pipes reject malformed transport input.
- Wallet use cases select expected command or query results.
- The HTTP response mapper maps successful and failed request results to the public transport contract.
- The Prisma adapter recognizes only database failures it can translate safely and rethrows unknown
  failures unchanged; translated errors retain the original failure as `cause`.
- The command processor catches only failures for which it performs replay or ambiguous-commit
  recovery.
- The global exception filter produces safe public envelopes without SQL, database metadata, or
  credentials.

## Data model and accounting

```mermaid
erDiagram
  PLAYER ||--o{ WALLET : owns
  WALLET ||--o{ TRANSACTION : records
  IDEMPOTENCY_RECORD ||--o| TRANSACTION : produces

  PLAYER {
    string id PK
  }
  WALLET {
    string id PK
    string playerId FK
    string currency
    decimal balance
  }
  TRANSACTION {
    string id PK
    string walletId FK
    enum type
    decimal amount
    string referenceId
    string idempotencyKey FK
    enum status
  }
  IDEMPOTENCY_RECORD {
    string key PK
    enum operation
    string requestHash
    enum status
    int httpStatus
    json responseBody
  }
```

`Transaction` is an append-only, single-wallet ledger whose positive amount receives its sign from
the transaction type:

| Type         |        Balance delta | Reference                |
| ------------ | -------------------: | ------------------------ |
| `DEPOSIT`    |            `+amount` | None                     |
| `WITHDRAWAL` |            `-amount` | None                     |
| `BET`        |            `-amount` | Game ID in metadata      |
| `WIN`        |            `+amount` | Original bet transaction |
| `ROLLBACK`   | Opposite of original | Original transaction     |

The mutable wallet balance is a transactional projection of that ledger. Money is stored as
`DECIMAL(18,2)`, calculated in PostgreSQL/Prisma Decimal, and emitted as fixed two-decimal strings.
Database migrations add checks for non-negative balances and positive transaction amounts, stable
history indexes, and partial unique indexes for completed win and rollback relationships.

## Command flow

All state-changing commands use short Prisma interactive transactions at PostgreSQL `READ COMMITTED` isolation.
The durable idempotency claim, wallet effect, ledger entry, and exact presented command result commit
together.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as NestJS API
  participant S as Command service
  participant M as Command coordinator
  participant I as Command processor
  participant R as Transaction-scoped repository
  participant D as PostgreSQL
  participant B as Redis balance cache

  C->>A: POST command + API key + idempotency key
  A->>A: authenticate and validate
  A->>S: validated command
  S->>M: command + named financial operation
  M->>M: construct canonical identity
  M->>I: process command
  I->>D: check completed command result
  alt completed exact duplicate
    D-->>I: stored status and body
    I-->>M: replay exact result
  else first execution
    I->>D: BEGIN + claim key
    I->>M: invoke handler with transaction-scoped repository
    M->>R: resolve player and wallet
    M->>S: invoke named financial operation
    S->>R: resolve references and update wallet
    alt successful command
      S->>R: insert immutable ledger entry
      I->>D: store 200 response
    else deterministic domain rejection
      I->>D: store 4xx response without wallet effect
    end
    I->>D: COMMIT
    I-->>M: committed result
  end
  M->>B: invalidate only after successful result
  M-->>S: command result
  S-->>A: command result
  A-->>C: presented status and body
```

Authentication, validation, rate-limit rejection, and infrastructure failures without a committed
effect are not stored as completed command results. This lets callers retry safely with the same key.

## Concurrency control

Credits use atomic increments. Withdrawals, bets, and rollback of a credit use one conditional SQL
update:

```sql
UPDATE "Wallet"
SET "balance" = "balance" - :amount
WHERE "id" = :walletId AND "balance" >= :amount
RETURNING "balance";
```

This update is the debit linearization point. A competing writer waits for the row lock and
PostgreSQL re-evaluates the predicate against the newly committed balance. Overspending is therefore
prevented at the database boundary rather than by a stale application-side check.

```mermaid
sequenceDiagram
  participant A as Debit A: 100
  participant B as Debit B: 100
  participant D as PostgreSQL wallet: 150

  A->>D: conditional debit
  D-->>A: update succeeds; balance 50
  B->>D: conditional debit
  Note over B,D: waits for A's row lock
  A->>D: insert ledger and COMMIT
  Note over B,D: predicate rechecked at balance 50
  D-->>B: zero rows updated
  B->>D: store INSUFFICIENT_BALANCE and COMMIT
```

Wins and rollbacks additionally lock the referenced immutable transaction with `FOR UPDATE`.
Partial unique indexes are final backstops for one completed win per bet and one completed rollback
per original transaction. The consistent lock order is:

1. Claim the idempotency key.
2. Lock the referenced transaction when applicable.
3. Update the wallet.
4. Insert the ledger row and store the response.

This strategy is distributed-safe: multiple stateless NestJS instances coordinate through their
shared PostgreSQL database. No process-local or Redis mutex is used.

## Idempotency and failure handling

The canonical request identity binds the operation, player, currency, normalized amount, and any
operation-specific reference. Its SHA-256 hash is stored with the key.

```mermaid
flowchart TD
  R[Validated command] --> F{Stored key exists?}
  F -->|yes| M{Identity hash matches?}
  M -->|yes| P[Replay exact stored status and body]
  M -->|no| X[409 IDEMPOTENCY_KEY_CONFLICT]
  F -->|no| C[Claim key inside DB transaction]
  C -->|won| E[Process wallet command]
  C -->|unique-key race lost| W[Read winner's durable result]
  W --> M
  E --> O[Commit wallet, ledger, and result atomically]
```

Transaction wait and execution times are bounded. An ambiguous commit failure checks the durable
idempotency record before returning `503 TEMPORARY_UNAVAILABLE`, so a committed result can still be
replayed. Unexpected exceptions roll back the entire transaction. Redis outages fail open for rate
limiting and fall back to PostgreSQL for balance reads; neither path can produce a partial financial
effect.

## Rollback

Rollback is a compensating transaction. It locks and validates the original, rejects wrong ownership,
rollback-of-rollback, settled-bet dependencies, and duplicate compensation. Reversing an original
debit credits the wallet atomically. Reversing an original credit applies the same conditional-debit
invariant and may return `INSUFFICIENT_BALANCE`. The original record remains unchanged, while the new
`ROLLBACK` entry references it.

## Observability and security

Structured operation logs include operation, player, outcome, duration, transaction ID when present,
and retry classification. Redis degradation is logged separately. Logs intentionally exclude API
keys, raw idempotency keys, request/response bodies, and credentials. Parameterized Prisma tagged
templates are used for raw SQL.

## Verification strategy

The Spec Kit tasks were implemented test-first. The suite covers HTTP contracts, exact decimal
behavior, persistence constraints, idempotency replay/conflict, rollback on failure, stable history,
cache and rate-limit degradation, and compensating rollback. Real PostgreSQL integration tests issue
overlapping requests through separate NestJS/Prisma pools to prove that:

- concurrent debits cannot overspend;
- concurrent duplicate keys create one effect and replay one result;
- concurrent wins settle one bet at most once;
- the final balance equals the opening balance plus completed ledger deltas; and
- correctness is unchanged when Redis is unavailable.

## Deliberate trade-offs and rejected alternatives

- A mutable balance plus immutable per-wallet ledger is sufficient for fictional coins. Real-money
  custody should use balanced double-entry accounts and counter-accounts.
- Row-level serialization is simpler than serializable isolation for one known wallet. Cross-wallet
  transfers or aggregate invariants would require a broader transaction and retry strategy.
- Offset pagination matches the required `page`/`limit` contract and is adequate for assignment-size
  history. A production ledger should add cursor pagination for deep scans.
- Fixed-window rate limiting is compact and measurable, but permits boundary bursts.
- Cache invalidation occurs after commit and is best-effort. PostgreSQL fallback preserves
  correctness; production event propagation should use an outbox or CDC.
- Idempotency records have no pruning policy within assignment scope.

Rejected alternatives include process-local or Redis financial locks, Redis as balance authority,
read-then-write debit checks, destructive ledger reversal, blanket serializable transactions for
single-wallet operations, a speculative repository layer with only one persistence implementation,
and Temporal merely to reorganize an in-process service. These wallet operations complete within one
short PostgreSQL transaction and do not wait on a durable multi-system business process. Temporal is
appropriate only if a future workflow must coordinate long-running work across system boundaries.

## Evolution beyond assignment scope

At roughly **10x load**, retain the accounting model and tune it using measurements:

- Budget Prisma pools across instances so PostgreSQL connection capacity is not exhausted.
- Measure hot-wallet contention; adding service instances cannot remove serialization on one wallet.
- Separate SQL execution time from row-lock wait time in metrics and traces.
- Define idempotency retention and archival within the API's promised retry window.
- Introduce cursor history when deep offset scans become a measured cost.

At roughly **100x load**, or earlier for real-money custody:

- Adopt balanced double-entry accounts with available, reserved, and posted funds.
- Partition ledger history and route a wallet consistently to an owning shard or worker.
- Write an outbox event in the wallet transaction for reliable cache invalidation, audit, reporting,
  and downstream processing.
- Establish automated reconciliation, compliant retention, tested backups, and disaster-recovery
  objectives.

These changes extend rather than replace the correctness core: PostgreSQL constraints, atomic ledger
writes, and durable idempotency continue to determine committed results.
