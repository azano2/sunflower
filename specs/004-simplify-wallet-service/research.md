# Research: Simplify Wallet Service

## Decision 1: Preserve the existing interactive transaction boundary

**Decision**: Leave `WalletIdempotencyExecutor` transaction ownership, isolation, maximum wait,
timeout, lock timeout, claim ordering, exact outcome storage, and ambiguous-failure recovery
unchanged.

**Rationale**: Prisma documents interactive transactions as the mechanism for application control
flow across multiple database operations and notes that all operations invoked on the transaction
client are enclosed in that transaction. It also recommends keeping transactions short. The current
executor already provides this boundary and changing it is unnecessary for readability.

**Primary source**: [Prisma transactions documentation](https://www.prisma.io/docs/orm/v6/prisma-client/queries/transactions)

**Alternatives considered**:

- Move transaction ownership into each operation: rejected because it duplicates correctness policy
  and expands the financial change surface.
- Split one mutation into multiple durable workflow activities: rejected because it loses the single
  database transaction and still requires idempotent activities.
- Increase isolation level or redesign retry behavior: rejected because this is a behavior-preserving
  refactor, not a concurrency redesign.

## Decision 2: Preserve atomic conditional debits at Read Committed

**Decision**: Keep the existing single-statement conditional debit and current isolation level.

**Rationale**: PostgreSQL documents that under Read Committed a competing `UPDATE` waits for the
first updater, then re-evaluates the `WHERE` condition against the updated row. That is the exact
property used by `balance >= amount` to prevent concurrent overspending. No readability refactor
needs to touch this linearization point.

**Primary source**: [PostgreSQL transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)

**Alternatives considered**:

- Application read-then-write validation: rejected because it is unsafe across concurrent instances.
- Process-local or Redis locking: rejected because PostgreSQL remains the financial authority.
- Serializable isolation: rejected because it would change runtime failure/retry behavior without a
  requirement.

## Decision 3: Preserve reference row locks and lock order

**Decision**: Leave `FOR UPDATE` reference locking and the current claim → reference → wallet →
ledger/outcome order unchanged.

**Rationale**: PostgreSQL states that `FOR UPDATE` blocks competing writers and lockers until the
transaction ends, and recommends consistent lock acquisition order to reduce deadlocks. Existing
win and rollback tests prove the current order; moving business code must not move database calls.

**Primary source**: [PostgreSQL explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html)

**Alternatives considered**:

- Re-query without locking: rejected because it weakens single-settlement and single-rollback safety.
- New advisory locks: rejected as redundant and behavior-changing.

## Decision 4: Extract responsibilities, not infrastructure

**Decision**: Add one query service and one mutation coordinator while keeping financial rules in
`WalletService`.

**Rationale**: The demonstrated readability problem is responsibility mixing and callback naming,
not missing distributed orchestration. This split creates cohesive ownership without changing
database calls or introducing a facade/handler hierarchy.

**Alternatives considered**:

- Rename helpers only: rejected because queries, business rules, and cross-cutting execution would
  remain interleaved in one large class.
- One class per operation: rejected because five tiny handlers plus a facade increase navigation and
  ceremony for this assignment.
- Keep a facade over query and mutation services: rejected because the controller can express the
  split directly and a facade adds another jump.
- Temporal: rejected because current operations are short, synchronous, and contained in one
  authoritative database transaction.

## Decision 5: Characterize first and keep all safety evidence

**Decision**: Use the existing behavior suite as the baseline, add a failing structural test before
production reorganization, and run increasingly broad gates after each mechanical extraction.

**Rationale**: The suite already covers contract, decimal, persistence, concurrency, idempotency,
rollback, cache, rate-limit, and failure semantics. A structural test makes the readability target
executable without weakening behavioral evidence.

**Alternatives considered**:

- Rewrite tests around new classes: rejected because that can accidentally encode changed behavior.
- Rely on code review alone: rejected because ownership regressions would not be executable.
