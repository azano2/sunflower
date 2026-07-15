# Research: Concurrent Player Wallet Service

**Date**: 2026-07-15

**Scope**: Current guidance for wallet ledgers, idempotent financial APIs, PostgreSQL concurrency,
Prisma transactions, and NestJS/Jest integration tests. Sources are official product or project
documentation unless explicitly identified as engineering guidance.

## Decision 1: Immutable transaction log plus transactional balance projection

**Decision**: Treat `Transaction` as the append-only wallet ledger and `Wallet.balance` as the fast
current-balance projection. Every committed ledger entry and its balance change are one atomic unit.
Use compensating entries for rollback; never delete history. Add a reconciliation assertion in tests
and describe a periodic reconciliation job as production-scale follow-up.

**Rationale**: Modern Treasury documents that posted ledger entries are immutable, reversals use a
second transaction, and account balances must remain explainable by their effective entries. Its 2025
wallet guidance recommends tying balance updates to immutable ledger entries, using atomic writes,
and treating cached balances as reconcilable derivatives.

**Home-assignment boundary**: Keep the scaffold's single-wallet transaction ledger. A full
double-entry chart of accounts would improve system-wide conservation and auditability, but it is a
material scope expansion beyond fictional coins and the 2–3 hour expectation.

**Alternatives considered**:

- Compute every balance from all transactions: clearest source of truth but needlessly expensive for
  every debit and still requires concurrency control around spendable funds.
- Full double-entry ledger: production gold standard, but requires platform and contra accounts,
  balancing rules, and a larger API/domain than the assignment requests.
- Mutable balance without ledger reconciliation: rejected because drift cannot be explained or
  repaired reliably.

**Sources**:

- [Modern Treasury: Ledger guarantees](https://docs.moderntreasury.com/ledgers/docs/ledgers-guarantees)
- [Modern Treasury: Transaction status and balances](https://docs.moderntreasury.com/ledgers/docs/transaction-status-and-balances)
- [Modern Treasury: Wallet balance engineering challenges](https://www.moderntreasury.com/journal/fintech-eng-challenges-part-i-different-balance-types-in-a-wallet)

## Decision 2: PostgreSQL `READ COMMITTED` plus atomic row updates

**Decision**: Use short Prisma interactive transactions at PostgreSQL's default `READ COMMITTED`
isolation. Credits use an atomic increment. Debits use one conditional statement equivalent to:

```sql
UPDATE "Wallet"
SET "balance" = "balance" - $amount
WHERE "id" = $wallet_id AND "balance" >= $amount
RETURNING "balance";
```

Zero updated rows maps to `INSUFFICIENT_BALANCE`. Keep the row lock until the ledger entry and stored
idempotency response are written and committed. Add `CHECK (balance >= 0)` as a database backstop.

**Rationale**: PostgreSQL documents that a concurrent updater waits, then re-evaluates the `WHERE`
condition against the newly committed row under `READ COMMITTED`. Therefore two debits cannot both
consume the same funds. `UPDATE` holds a row lock through transaction end, serializing writers to one
wallet while allowing unrelated wallets to proceed.

**Alternatives considered**:

| Option                                     | Strength                 | Cost / reason not primary                                                                               |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| Read-then-write                            | Simple-looking           | Rejected: classic lost-update/overspend race.                                                           |
| Process-local mutex                        | Easy in one process      | Rejected: no guarantee across API instances.                                                            |
| Redis distributed lock                     | Cross-process            | Adds lease/fencing/failure complexity; PostgreSQL still needs invariants.                               |
| `SELECT ... FOR UPDATE` for every mutation | Clear serialization      | Correct but adds a separate read; use only where a relationship must be checked before writing.         |
| Optimistic version/CAS                     | Avoids blocking          | Adds retry paths and a version column without benefit for a hot balance row that must serialize anyway. |
| `SERIALIZABLE` everywhere                  | Broad serial equivalence | Correct but introduces expected abort/retry overhead for a single predetermined wallet row.             |
| PostgreSQL advisory lock                   | Flexible logical lock    | Easier to misuse and unnecessary when a wallet row already exists.                                      |

**Escalation rule**: If a future operation enforces invariants across multiple wallets or predicate
sets, move that use case to `SERIALIZABLE` and retry the complete idempotent transaction on SQLSTATE
`40001` / Prisma `P2034` with bounded jitter. Do not partially retry statements.

**Sources**:

- [PostgreSQL 18: Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL 17: Explicit row locking](https://www.postgresql.org/docs/17/explicit-locking.html)
- [PostgreSQL 18: `UPDATE` and `RETURNING`](https://www.postgresql.org/docs/current/sql-update.html)
- [PostgreSQL 17: Check, unique, and partial-index constraints](https://www.postgresql.org/docs/17/ddl-constraints.html)

## Decision 3: Use Prisma interactive transactions with narrow safe raw SQL

**Decision**: Use `prisma.$transaction(async tx => ...)` for dependent wallet operations. Keep the
callback database-only and short, set explicit `maxWait` and `timeout`, and use tagged-template
`$queryRaw` only for PostgreSQL features Prisma schema/client cannot express cleanly, such as
`SELECT ... FOR UPDATE` and `UPDATE ... RETURNING` if the installed client cannot return an atomic
conditional update. Never use `*RawUnsafe` with request data.

**Rationale**: Prisma supports interactive transactions and PostgreSQL isolation levels, recommends
short transactions, exposes raw queries inside transactions, and maps known conflicts such as unique
violations (`P2002`) and serializable/deadlock failures (`P2034`). Queries within one transaction use
one connection, so wrapping them in `Promise.all` does not create database parallelism.

**Alternatives considered**:

- Prisma `updateMany` with atomic decrement and a follow-up read is acceptable and avoids raw SQL;
  prefer it if the installed Prisma Decimal behavior and return needs are verified by a failing test.
- A repository abstraction around Prisma is deferred; it would add indirection without a second
  persistence implementation.

**Sources**:

- [Prisma: Transactions and batch queries](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)
- [Prisma: Raw queries](https://www.prisma.io/docs/orm/prisma-client/using-raw-sql/raw-queries)
- [Prisma: Client error reference](https://www.prisma.io/docs/orm/reference/error-reference)

## Decision 4: Store request identity and original outcome for idempotency

**Decision**: Add a dedicated idempotency record keyed globally by the validated header. Bind it to
operation, player, currency, and a SHA-256 hash of a canonical validated request. Reserve the key in
the same transaction that produces the wallet effect, then store the exact HTTP status and JSON body
before commit. On a concurrent unique-key race, read the winner after rollback: replay an identical
request or return `409 IDEMPOTENCY_KEY_CONFLICT` for different identity.

Store deterministic executed domain outcomes (including insufficient balance and settlement errors).
Do not store authentication failures, DTO/header validation failures, connection failures, or
transaction failures that committed no effect. Retain keys indefinitely for this assignment; define
retention/tenant scoping only as production follow-up.

**Rationale**: A unique key on `Transaction` alone cannot replay the original response, detect changed
payload reuse, or represent executed requests with no ledger entry. Stripe documents result replay,
parameter comparison, high-entropy keys up to 255 characters, and the distinction between endpoint
execution results and validation/concurrent pre-execution conflicts.

**Sources**:

- [Stripe: Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Stripe: Idempotency errors](https://docs.stripe.com/error-handling#idempotency-errors)
- [Prisma: Designing idempotent APIs](https://www.prisma.io/docs/orm/prisma-client/queries/transactions#idempotent-apis)

## Decision 5: Enforce one win per bet with lock plus unique backstop

**Decision**: Within the win transaction, reserve idempotency, select and lock the referenced bet,
verify same player wallet/currency and `BET` type, then check for an existing win before crediting.
Add a PostgreSQL partial unique index on completed `WIN.referenceId` as the final invariant.

**Rationale**: The lock makes the expected loser return the documented `BET_ALREADY_SETTLED` rather
than a database error, while the unique index protects against missed application checks. PostgreSQL
supports partial unique indexes for uniqueness over only qualifying rows.

**Alternative considered**: A dedicated `BetSettlement` table or self-relation is more explicit but
adds an entity the assignment does not otherwise need. Revisit if bets gain a richer lifecycle.

**Source**: [PostgreSQL 17: Constraints and partial unique indexes](https://www.postgresql.org/docs/17/ddl-constraints.html)

## Decision 6: Test through NestJS with real PostgreSQL concurrency

**Decision**: Keep small isolated unit tests for validation/error mapping, but prove all financial
invariants through Nest applications created with `@nestjs/testing`, Supertest HTTP requests, and the
real PostgreSQL 16 service. Launch request promises before awaiting them, use `Promise.allSettled`,
assert exact status counts and database state, and repeat the overspend test ten times. For the primary
distributed-safety proof, run two independent Nest applications/Prisma pools against the same database
and use a test-only interceptor barrier that releases all arrived requests together. An optional deeper
PostgreSQL-specific test may pre-hold the wallet row and observe lock waiters.

Each concurrency request uses a different key except the dedicated duplicate-key test. Seed unique
players/wallets per test, clean in dependency order, avoid sharing state across Jest workers, await
every promise, and fail on open handles instead of hiding them where practical.

**Rationale**: Unit mocks cannot reproduce database lock, constraint, or isolation behavior. Nest's
official testing utilities create a full application context and integrate with Supertest; Jest
requires returned/awaited asynchronous work.

**Sources**:

- [NestJS: Testing and Supertest E2E setup](https://docs.nestjs.com/fundamentals/testing)
- [Jest: Testing asynchronous code](https://jestjs.io/docs/asynchronous)
- [Prisma: Integration testing with a real database](https://www.prisma.io/docs/orm/prisma-client/testing/integration-testing)
- [Jest CLI: `runInBand`, `detectOpenHandles`, and `forceExit`](https://jestjs.io/docs/cli)

## Decision 7: Bonuses remain isolated and subordinate

**Decision**:

- **Redis cache**: Only cache a separately defined balance-read endpoint after DB commit. Writes and
  debit decisions always use PostgreSQL. Invalidate/update after commit and fall back to DB on miss or
  Redis failure. Since the required API has no balance-read endpoint, this bonus is not useful unless
  that small contract extension is explicitly selected.
- **Rollback**: Lock the original transaction, create one compensating `ROLLBACK` entry, and update
  balance atomically. Reversing a credit uses the same conditional-debit invariant; never mutate or
  delete the original. Reject dependent or already reversed transactions.
- **Rate limit**: Apply only to new operations after an exact completed idempotent replay check, so a
  retry can retrieve its stored result. Use Redis atomic counters with a documented per-player/IP
  window; fail open on Redis outage for this assignment and log the degradation.
- **Design document**: Summarize invariants, choices, failure handling, and evolution at 10x/100x.

**Alternatives considered**: Redis as balance authority or distributed-lock owner is rejected because
it duplicates PostgreSQL truth and creates split-brain/fencing concerns.

**Source**: [Modern Treasury: Wallet caching and reconciliation guidance](https://www.moderntreasury.com/journal/fintech-eng-challenges-part-i-different-balance-types-in-a-wallet)

Additional cache source: [Redis: Cache-aside pattern](https://redis.io/docs/latest/develop/use-cases/cache-aside/)
