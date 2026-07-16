# Player Wallet Service Design

## Design objective

This service manages fictional `SC` and `GC` balances. Its design optimizes for explainable
financial correctness under retries, concurrent requests, multiple stateless API instances, and
optional-infrastructure failure.

PostgreSQL is the financial authority. Redis is used only for fail-open abuse protection; it never
authorizes a debit, stores a committed outcome, or serves a balance.

## Invariants

1. A committed wallet balance is never negative.
2. Every successful command updates the balance and appends one immutable ledger entry atomically.
3. The stored balance reconciles to the opening balance plus completed ledger deltas.
4. One idempotency key is bound to one canonical operation, player, currency, amount, and reference.
5. An exact duplicate replays the original status and body without another wallet effect.
6. A bet has at most one completed win; an original transaction has at most one completed rollback.
7. Rollback appends compensation and never edits or deletes financial history.
8. Redis failure cannot weaken financial correctness or authoritative balance reads.

These invariants are enforced at more than one layer where useful: request validation narrows input,
application policy selects legal operations, and PostgreSQL provides the final concurrency and
integrity backstops.

## Architecture and ownership

```mermaid
flowchart LR
  Client --> Guard[API key + validation]
  Guard --> Controller[WalletController]
  Controller --> Commands[WalletCommandService]
  Commands --> Processor[WalletCommandProcessor]
  Processor --> Adapter[PrismaWalletRepository]
  Adapter --> DB[(PostgreSQL)]
  Controller --> Queries[WalletQueryService]
  Queries --> Adapter
  Processor -. rate check .-> Redis[(Redis)]
```

| Owner                      | Responsibility                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| DTOs, pipes, API-key guard | Transport shape, exact-money validation, required headers, authentication                      |
| `WalletController`         | Route extraction and presentation of application results                                       |
| `WalletCommandService`     | Request identity, player/wallet eligibility, and operation-specific financial policy           |
| `WalletCommandProcessor`   | Durable replay/claim, bounded database transaction, outcome persistence, and operation logging |
| `WalletRepository`         | Application-facing persistence contract                                                        |
| `PrismaWalletRepository`   | Prisma queries, conditional SQL, row locks, ledger writes, and known uniqueness conflicts      |
| `WalletQueryService`       | Authoritative balance and deterministic transaction-history reads                              |
| `WalletHttpResponseMapper` | Status, response body, retry headers, and defensive stored-outcome decoding                    |
| `WalletExceptionFilter`    | Safe framework/domain/infrastructure error envelopes                                           |

The command path intentionally has no command bus, generic unit of work, or pass-through
coordinator. The processor is explicitly database-aware because idempotency and wallet effects must
share one Prisma transaction. Financial policy remains independent of generated ORM types and works
through a transaction-scoped repository.

## Money representation

The supplied HTTP contract uses JSON numbers. JavaScript cannot safely express the full
`DECIMAL(18,2)` input range, so the public command maximum is deliberately narrower:
`1000000000.00`.

`MoneyAmount.from` is the only public numeric constructor. It:

1. Rejects non-numbers, non-finite values, zero, negatives, fractional cents, and values above the public maximum.
2. Converts the parsed number to decimal text once.
3. Multiplies with Decimal.js and requires integral cents.
4. Constructs the value from those cents instead of performing binary money arithmetic.
5. Serializes identity, ledger, and response values with exactly two decimals.

The database retains `DECIMAL(18,2)`. Stored balances may exceed one command's maximum through
multiple credits, and legacy stored transaction amounts remain reversible through the trusted
decimal constructor.

Changing the API to string amounts would allow the full database range exactly, but it would break
the supplied request contract. Accepting a knowingly unsafe numeric range would be worse.

## Accounting model

`Wallet.balance` is the efficient current-state projection. `Transaction` is an append-only
single-wallet ledger whose positive amount receives its direction from the type:

| Type         |        Balance delta | Reference            |
| ------------ | -------------------: | -------------------- |
| `DEPOSIT`    |            `+amount` | none                 |
| `WITHDRAWAL` |            `-amount` | none                 |
| `BET`        |            `-amount` | game ID in metadata  |
| `WIN`        |            `+amount` | original bet         |
| `ROLLBACK`   | opposite of original | original transaction |

Database migrations enforce:

- non-negative wallet balances;
- positive transaction amounts;
- unique player/currency wallets;
- deterministic wallet-history ordering;
- one completed win for a reference; and
- one completed rollback for a reference.

The model is appropriate for fictional game coins. Real-money custody should use balanced
double-entry accounts and explicit available, reserved, pending, and posted states.

## Atomic command and idempotency flow

```mermaid
sequenceDiagram
  participant C as Client
  participant S as CommandService
  participant P as CommandProcessor
  participant R as Repository
  participant D as PostgreSQL

  C->>S: validated command + idempotency key
  S->>S: exact amount + canonical request identity
  S->>P: process(identity, operation)
  P->>D: read existing key
  alt completed matching key
    D-->>P: stored status and body
    P-->>C: exact replay
  else changed identity
    P-->>C: 409 conflict
  else first execution
    P->>D: BEGIN, set lock timeout, claim key
    P->>R: invoke operation with transaction-scoped repository
    R->>D: wallet effect + immutable ledger entry
    P->>D: store presented status/body and COMMIT
    P-->>C: committed result
  end
```

The request hash is SHA-256 over a versioned canonical array containing operation, player, currency,
fixed-scale amount, and the operation-specific reference. A database primary key provides global
idempotency-key uniqueness.

The claim, identity, wallet mutation, ledger insertion, settlement link, and stored outcome share one
transaction. Expected domain rejections are also stored for exact replay. Authentication,
validation, rate-limit rejection, and infrastructure failures without a committed effect are not
stored, so the same key can retry safely.

Concurrent first use is resolved by the unique-key winner. The loser reads and validates the
winner's durable result. Ambiguous transaction failures also check durable state before returning
`503 TEMPORARY_UNAVAILABLE`. Stored JSON is decoded defensively; malformed status/body combinations
produce the same sanitized 503 rather than unchecked application data.

## Debit concurrency

Credits use atomic database increments. Withdrawals, bets, and compensation that reverses a credit
use one conditional update:

```sql
UPDATE "Wallet"
SET "balance" = "balance" - :amount,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = :walletId
  AND "balance" >= :amount
RETURNING "balance";
```

This statement is the debit linearization point. At PostgreSQL `READ COMMITTED`, a competing updater
waits for the row lock and then re-evaluates its predicate against the committed row. Two `100.00`
debits against `150.00` therefore yield exactly one success, one insufficient-balance result, and a
final balance of `50.00`.

The database check constraint is an independent last line of defense. No read-then-write balance
check, process-local mutex, or Redis lock participates in correctness. The design therefore holds
across independent NestJS instances sharing PostgreSQL.

Prisma transaction acquisition, transaction duration, and PostgreSQL lock waits are bounded by
configuration. Deadlocks, serialization conflicts, and lock timeouts are classified as retryable or
resolved through durable idempotency state; arbitrary database errors are not blindly retried.

## Win and rollback concurrency

A win locks its referenced bet with `FOR UPDATE`, verifies wallet ownership/type/status, checks for a
completed settlement, credits the wallet, and inserts a referencing `WIN`. A partial unique index on
completed win references is the final race backstop.

Rollback is compensation, not deletion. It locks the original transaction, verifies ownership and
reversibility, rejects rollback-of-rollback and settled-bet reversal, applies the opposite wallet
effect, and appends a referencing `ROLLBACK`. Reversing a credit uses the same conditional-debit
rule and can fail if those funds are no longer available. A second partial unique index prevents
duplicate completed compensation.

The consistent mutation order is:

1. Claim idempotency key.
2. Lock a referenced transaction when needed.
3. Mutate the wallet row.
4. Insert the ledger entry.
5. Store the public outcome and commit.

## Balance and Redis decision

`GET /balance` reads the indexed wallet row directly from PostgreSQL. This makes a read started after
a successful command observe that command or a later committed value.

The earlier cache-aside bonus was removed. Invalidating after commit does not prevent an older
in-flight cache miss from repopulating stale data, and invalidation failure creates another stale
path. Correcting that properly would require versioned write-through coordination or durable repair
intent such as an outbox. That complexity is unjustified for one indexed lookup in a home assignment.

Redis remains useful for optional fixed-window per-player and per-IP rate limiting. Its Lua script
updates both counters atomically. Failure is logged and fails open because abuse protection must not
become a financial availability dependency. Completed idempotent replays and identity conflicts are
resolved before quota consumption.

## Errors, observability, and security

All public failures use `{ "error": "CODE", "message": "..." }`. Expected domain failures map to
stable statuses; rate limiting adds `Retry-After`. Unknown failures are redacted. No SQL detail,
constraint name, stack trace, API key, Redis credential, or raw idempotency key is returned.

Structured operation logs include operation, player, outcome, duration, transaction ID when present,
and retry classification. Parameterized Prisma tagged templates are used for raw SQL. API keys and
request bodies are intentionally excluded from operation logs.

## Verification strategy

Behavior changes are introduced at public seams: value-object/DTO validation, HTTP contracts,
command services, and durable PostgreSQL outcomes. The suite covers:

- exact money boundaries and zero-effect rejection;
- success and error contracts, headers, and defensive replay decoding;
- atomic rollback after injected ledger failure;
- sequential and concurrent idempotency;
- exact-balance and one-cent-short debits;
- independent-application debit, credit, win, rollback, and duplicate-key races;
- database constraints and ledger reconciliation;
- authoritative balance reads with stale or unavailable Redis;
- rate limiting and fail-open Redis behavior; and
- import-direction and application/ORM boundaries.

The executable verification commands live in [README.md](README.md) and CI. Documentation avoids
recorded test totals so evidence cannot silently become stale. CI also rejects high or critical
production dependency advisories without forcing a framework-major upgrade into the assignment.

## Deliberate trade-offs

- Offset pagination preserves the required `page`/`limit` API and is sufficient here; deep production
  history should use a stable cursor.
- One mutable projection plus immutable entries is compact for game coins; it is not a general ledger.
- `READ COMMITTED` plus explicit conditional updates/locks is easier to reason about than applying
  serializable isolation and broad retries to every operation.
- Idempotency retention/pruning is not implemented because no retry-window contract was supplied.
- The fixed-window limiter permits boundary bursts; a token bucket would be fairer if measurements required it.
- The repository is wallet-specific, not a speculative generic persistence framework.

Rejected approaches include application-side balance checks, process-local or Redis financial
locks, Redis as balance authority, destructive reversal, blanket transaction retries, speculative
CQRS infrastructure, microservices, event sourcing, and workflow orchestration for commands that
complete inside one short database transaction.

## Evolution at higher scale

At roughly 10x measured load:

- budget Prisma connection pools across instances;
- measure row-lock wait separately from SQL execution time;
- identify hot wallets, because more app instances cannot remove per-wallet serialization;
- introduce cursor history for measured deep-pagination cost;
- define and automate idempotency retention; and
- add latency, conflict, timeout, reconciliation, and Redis-degradation metrics.

At roughly 100x load, or earlier for real-money custody:

- move to balanced double-entry accounting with explicit fund states;
- partition ledger history and route a wallet consistently to an owning shard/worker;
- write an outbox event in the financial transaction for downstream reporting and cache projections;
- add automated reconciliation, archival, tested backups, and disaster-recovery objectives; and
- introduce a versioned read model only where measured traffic justifies its consistency machinery.

These changes extend the core rather than replace it: database constraints, atomic ledger writes,
conditional debits, and durable request identity remain the source of committed truth.
