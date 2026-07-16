# Research: Wallet Submission Hardening

## Decision 1: Preserve conditional debits at `READ COMMITTED`

**Decision**: Keep the existing atomic conditional debit and bounded interactive transaction.

**Rationale**: PostgreSQL waits on a competing updater and re-evaluates the `WHERE` predicate against
the updated row. This makes `balance >= amount` the debit linearization rule. Prisma supports the
current isolation and bounded transaction options.

**Alternatives considered**: Process-local lock (not distributed), Redis financial lock (wrong
authority), blanket serializable isolation (extra retry complexity without a cross-row invariant),
read-then-write balance check (unsafe).

**Sources**:

- [PostgreSQL transaction isolation](https://www.postgresql.org/docs/16/transaction-iso.html)
- [Prisma transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)

## Decision 2: Retain numeric requests with a conservative public maximum

**Decision**: Keep numeric `amount` for assignment compatibility, set the public maximum to
`1,000,000,000.00`, normalize through integer cents, and reject anything not exactly supported.

**Rationale**: The current API exposes nearly the entire `DECIMAL(18,2)` range through an IEEE-754
number boundary. JSON guidance warns that receivers may not agree on high-precision values. A
conservative documented bound retains every realistic assignment case without changing request shape.

**Alternatives considered**: Decimal strings (best for a new API but contract-breaking), accepting
both strings and numbers (unrequested surface), raw lossless parser (extra dependency and complexity),
keeping the storage maximum as the API maximum (silent precision risk).

**Source**: [RFC 8259 section 6](https://www.rfc-editor.org/rfc/rfc8259.html#section-6)

## Decision 3: Remove the balance cache rather than claim strict freshness

**Decision**: Serve the optional balance endpoint from PostgreSQL and remove Redis balance caching.
Retain Redis only for rate limiting.

**Rationale**: Cache-aside does not guarantee consistency and suits data that tolerates staleness. A
strict read-after-write cache under Redis failure needs write-through coordination and durable repair
intent. That is not justified for one indexed assignment read.

**Alternatives considered**: Generation-token fill protection (does not repair failed invalidation),
double delete (timing heuristic), write-through Redis (makes command completion depend on Redis),
outbox repair (production-grade but excessive), accepting bounded staleness (weakens wallet UX).

**Sources**:

- [Azure Cache-Aside pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside)
- [Write-through caching architecture](https://learn.microsoft.com/en-us/azure/architecture/databases/architecture/write-through-caching-azure-sql-managed-redis)

## Decision 4: Preserve durable result replay

**Decision**: Keep request fingerprints, one durable key identity, and replay of the completed success
or deterministic error. Keep in-flight resolution bounded and database-backed.

**Rationale**: This matches current assignment semantics and current IETF guidance for fingerprints
and returning a previously completed result.

**Alternatives considered**: Key-only deduplication (permits changed-payload ambiguity), transaction
row only (cannot replay rejected outcomes), Redis idempotency (not durable enough), re-executing failed
duplicates (changes original result).

**Source**: [IETF Idempotency-Key draft](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header)

## Decision 5: Simplify by deletion

**Decision**: Remove the coordinator hop, cache subsystem, test-only processor API, hidden dependency
fallbacks, and evaluator-facing process artifacts. Do not introduce a command bus, handler hierarchy,
outbox, or new runtime dependency.

**Rationale**: The financial complexity is already isolated in the processor and repository. The
remaining score risk is accidental complexity and presentation, so deletion provides more value than
new patterns.

**Alternatives considered**: Full clean-architecture rewrite (high regression risk), per-operation
handlers (more files for five commands), preserving all layers and documenting them (does not reduce
cognitive load).
