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
6. A bet has at most one completed win; an original transaction has at most one completed rollback;
   and a bet is never both settled and reversed.
7. Rollback appends compensation and never edits or deletes financial history.
8. Redis failure cannot weaken financial correctness or authoritative balance reads.

These invariants are enforced at more than one layer where useful: request validation narrows input,
application policy selects legal operations, and PostgreSQL provides the final concurrency and
integrity backstops.

## Architecture and ownership

```mermaid
flowchart LR
  Client --> Guards[API key + rate limit + validation]
  Guards --> Controller[WalletController]
  Controller --> Commands[WalletCommandService]
  Commands --> Processor[WalletCommandProcessor]
  Processor --> Queries[wallet.queries]
  Queries --> DB[(PostgreSQL)]
  Controller --> Reads[WalletQueryService]
  Reads --> Queries
  Guards -. quota check .-> Redis[(Redis)]
```

| Owner                      | Responsibility                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| DTOs, pipes, API-key guard | Transport shape, exact-money validation, required headers, authentication                      |
| `WalletRateLimitGuard`     | Per-player and per-IP quota, applied to mutating routes before any database work               |
| `WalletController`         | Route extraction; returns a body or lets a domain error propagate                              |
| `WalletCommandService`     | Request identity, player/wallet eligibility, and operation-specific financial policy           |
| `WalletCommandProcessor`   | Durable replay/claim, bounded database transaction, outcome persistence, and operation logging |
| `wallet.queries`           | Conditional SQL, row locks, ledger writes, and known uniqueness conflicts                      |
| `WalletQueryService`       | Deterministic transaction-history reads                                                        |
| `WalletHttpResponseMapper` | Status, response body, and retry headers                                                       |
| `WalletExceptionFilter`    | The single place any error becomes an HTTP envelope                                            |

The command path has no command bus, generic unit of work, or pass-through coordinator. The
processor is explicitly database-aware because idempotency and wallet effects must share one Prisma
transaction; the service owns financial policy and knows nothing about claims or replay. That split
is the reason both exist — not layering for its own sake.

Persistence is a module of functions that take their client first, so a caller inside `$transaction`
passes the transaction and a caller outside passes the pooled service. There is no transaction-scoped
rebinding to forget and no repository interface to keep in sync with its only implementation.

### One error mechanism

Every failure is a `throw walletErrors.x()`, and `WalletExceptionFilter` is the only thing that
renders one. Services return response bodies; there is no success/failure result type crossing a
layer boundary, no conversion between throwing and returning, and therefore no second place where a
`Retry-After` header can be silently dropped.

The single exception is deliberate and contained: `WalletCommandProcessor` holds a rejection as a
value, privately, because it must durably store and log an outcome _before_ deciding to raise it.
That type does not leave the file.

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

### Why `ROLLED_BACK` is never written

The scaffold's `TransactionStatus` enum offers `COMPLETED` and `ROLLED_BACK`. This service only ever
writes `COMPLETED`, and that is a decision rather than an omission.

A ledger entry is a record of something that happened. Reversal is a _new_ fact, expressed by a
`ROLLBACK` entry that references the original; the original's own history does not change. Marking
the original would make entries mutable and contradict the invariant that reversals never edit
history — for a flag that a reader can already derive from the referencing entry.

It would also be quietly destructive. Both partial unique indexes are scoped
`WHERE ... AND status = 'COMPLETED'`, so flipping a reversed win's status would drop it out of
`Transaction_completed_win_reference_key` and silently re-open a settled bet for a second
settlement. The `status` column stays in responses because it is part of the supplied contract and
distinguishes a committed entry from a future non-terminal state; it is not a reversal flag.

A consumer asking "is this entry still in effect?" answers it by looking for a `ROLLBACK` entry
whose `referenceId` is that entry — which is exactly what `hasCompletedRollback` does.

The cost of that decision is a real obligation, and it is worth stating because missing it is exactly
how this design bites. Because a reversed entry keeps `status = 'COMPLETED'`, nothing on the row
itself marks it void; void-ness is only derivable from the referencing entry. Every reader that cares
must therefore ask. `settleWin` did not: it checked `hasCompletedWin` but not `hasCompletedRollback`,
so a bet that had been rolled back — stake already refunded — could still be settled, paying the
player twice for one voided bet. The rollback path already refused the opposite order (settled bet →
`TRANSACTION_NOT_REVERSIBLE`), which is what made the gap easy to miss: the asymmetry looked like
symmetry. `settleWin` now performs the mirror check and returns `BET_ALREADY_SETTLED`.

The database cannot backstop this one. Both partial unique indexes are per reference and per type, so
they permit one completed `WIN` and one completed `ROLLBACK` against the same bet; nothing at the
schema level forbids the pair. The guard is race-safe regardless, because both paths lock the same
ledger row with `FOR UPDATE` before deciding — the bet row is the linearization point for settlement
and reversal alike, so the second transaction to arrive reads the first's committed entry. That is
the same argument the conditional debit relies on, applied to a different row.

## Atomic command and idempotency flow

```mermaid
sequenceDiagram
  participant C as Client
  participant S as CommandService
  participant P as CommandProcessor
  participant Q as wallet.queries
  participant D as PostgreSQL

  C->>S: validated command + idempotency key
  S->>S: exact amount + canonical request identity
  S->>P: execute(identity, operation)
  P->>D: read existing key
  alt completed matching key
    D-->>P: stored status and body
    P-->>C: exact replay
  else changed identity
    P-->>C: 409 conflict
  else first execution
    P->>D: BEGIN, set lock timeout, claim key
    P->>Q: invoke operation, passing the transaction as client
    Q->>D: wallet effect + immutable ledger entry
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

`GET /balance` reads the indexed wallet row directly from PostgreSQL. A read started after a
successful command therefore observes that command, or a later committed value. No cache sits in
front of it.

The assignment's first bonus proposes caching the balance in Redis. It was evaluated and declined on
correctness grounds, which is worth stating plainly rather than leaving as an apparent gap. A wallet
balance is the one value in this service that must not be stale: it is what a player is told they can
spend. Cache-aside cannot promise that. A reader that misses the cache and then stalls can repopulate
a value that a commit has already superseded, so the write ordering that would make invalidation
sufficient is not available to the writer. Invalidation failure adds a second stale path with a
different duration. Correcting both properly needs versioned write-through coordination, or durable
repair intent such as an outbox — real machinery, whose failure modes then also need tests.

What it would buy is one indexed primary-key lookup, which PostgreSQL already serves from shared
buffers in well under a millisecond. Trading read-after-write correctness on a financial value for
that is a bad trade at this scale, and the honest engineering answer is to decline the bonus and say
why. A cache becomes justified under measured read load that PostgreSQL cannot serve, and it should
then be designed as a versioned read model rather than retrofitted as cache-aside.

Redis is still used, for optional fixed-window per-player and per-IP rate limiting. Its Lua script
updates both counters atomically. Failure is logged and fails open, because abuse protection must not
become a financial availability dependency. `test:redis-off` runs the suite with the limiter excluded
to prove that no financial guarantee and no balance read depends on Redis being reachable.

### Rate-limit quota trade-off

The limiter runs in `WalletRateLimitGuard`, in front of PostgreSQL, and is applied to the five
mutating routes individually rather than to the controller — controller-level would also meter reads,
and history and balance are not the abuse surface worth shedding.

Because the guard runs first, a replayed request and an idempotency conflict both consume quota. That
is deliberate. A limiter exists to protect the resource behind it, and a replay is real work arriving
over the wire: it costs a connection, a parse, and a query regardless of whether it ends in a new
wallet effect. Metering only novel commands would let a client replay one key without limit and still
reach the database on every request. The cost of this choice is that a client retrying aggressively
against a network timeout can exhaust its own quota on requests that were never going to move money;
`Retry-After` tells it how long to wait, and the idempotency key means the eventual retry is still
exact. A limiter that ran after replay resolution would invert that trade and protect nothing.

### Global idempotency-key namespace

An idempotency key is the primary key of the idempotency table, so the namespace is global rather than
per player. A second player reusing a key that is already bound to a different request receives
`409 IDEMPOTENCY_KEY_CONFLICT` instead of getting a separate command.

Scoping keys per player would be defensible, and would let two clients pick `retry-1` independently.
Global was chosen because the failure it produces is loud and safe: a caller that reuses a key learns
immediately, at the first request, rather than discovering that its key means different things in
different scopes. Callers are expected to generate unique keys — a UUID satisfies this trivially — and
a collision between two players under that expectation is a client bug worth surfacing, not a case
worth silently accommodating. The conflict response is the same one a single player gets for reusing
a key with a changed payload, so there is one rule to learn rather than two.

## Errors, observability, and security

All public failures use `{ "error": "CODE", "message": "..." }`. Expected domain failures map to
stable statuses; rate limiting adds `Retry-After`. Unknown failures are redacted. No SQL detail,
constraint name, stack trace, API key, Redis credential, or raw idempotency key is returned.

Structured operation logs include operation, player, HTTP status, duration, transaction ID when
present, a `resultCode` (the public error code, or `COMPLETED`), and a `resolution` describing how the
answer was reached — `executed`, `replayed`, `recovered`, `conflict`, `retryable`, or `failed`. The
two are separate fields because they answer different questions, and naming them for what they hold
is what keeps a log searchable a year later. Parameterized Prisma tagged templates are used for raw
SQL. API keys and request bodies are intentionally excluded from operation logs.

## Verification strategy

Behavior changes are introduced at public seams: value-object/DTO validation, HTTP contracts,
command services, and durable PostgreSQL outcomes. The suite covers:

- exact money boundaries and zero-effect rejection;
- success and error contracts, headers, and defensive replay decoding;
- atomic rollback after injected ledger failure;
- sequential and concurrent idempotency, including the global key namespace;
- exact-balance and one-cent-short debits;
- independent-application debit, credit, win, rollback, and duplicate-key races;
- lock ordering under contention — a win racing a rollback on one bet, and a rollback racing a debit
  on one wallet — asserting no deadlock surfaces as a 500 or 503 and that the wallet still reconciles;
- known P2002 conflicts translating to domain errors while retaining the driver error as `cause`;
- database constraints and ledger reconciliation;
- read-after-write balance reads against PostgreSQL, including with Redis unavailable; and
- rate limiting and fail-open Redis behavior.

Tests that asserted our own writes back to us were removed rather than kept for the count. An
architecture test that regex-matched import lines had an allowlist that excused the single file
violating it, so it proved nothing; the stored-outcome re-validation defended against records this
same transaction had just written; and two stub-only suites existed solely to mock the repository port
that no longer exists. Their removal is a deliberate reduction in false confidence, with the trade
noted below.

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
- Stored idempotent outcomes are no longer re-validated on read. A record corrupted after commit by
  something outside this service would replay as a `200` rather than a sanitized `503`. The
  re-validation defended against writes this service had itself just made in the same transaction,
  which is not a threat model; the malformed-JSON decode guard remains.

## Rejected abstractions

What was deliberately not built matters as much as what was, and each of these was removed after
being tried:

- **A repository port.** `WalletRepository` had exactly one implementation, and its most important
  consumer could not use it as declared: the processor needed transaction-scoped queries, so the port
  grew a `forTransaction` rebinding, an injected client it sniffed with `'$transaction' in this.client`,
  and an interface of eleven methods to keep in sync with its only implementor. An abstraction whose
  own consumer must bypass it is not decoupling anything. Persistence is now a module of functions
  taking their client first: a caller inside `$transaction` passes the transaction, a caller outside
  passes the pooled service, and the seam that was pretended at is now explicit in the signature. If a
  second store ever appears, the port can be extracted then, against a real second case.
- **A success/failure result type crossing layers.** `WalletCommandResult`, `WalletQueryResult`, and
  `WalletFailure` converted domain errors into values, which every caller then had to convert back.
  The exception filter already renders every domain error at one place, so the conversion bought
  nothing and cost a real bug: the controller's result path dropped `Retry-After`. One mechanism —
  `throw walletErrors.x()` — cannot drift from itself.
- **A generic error-recovery callback.** Only ambiguous transaction failure needs to consult durable
  state before answering, so that recovery is written once, inline, where it happens rather than
  parameterized for the one caller that exists.

Also rejected: application-side balance checks, process-local or Redis financial locks, Redis as
balance authority, destructive reversal, blanket transaction retries, speculative CQRS infrastructure,
microservices, event sourcing, and workflow orchestration for commands that complete inside one short
database transaction.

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
