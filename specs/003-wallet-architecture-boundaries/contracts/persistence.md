# Internal Contract: Wallet Persistence

The application-owned persistence port provides semantic wallet operations for reads, atomic balance mutation, ledger append, and transaction locking. Transaction-scoped work receives an implementation bound to the same database transaction as the idempotency claim and stored outcome.

The contract MUST NOT expose Prisma clients, generated database models, raw queries, SQL fragments, or database error codes. The Prisma adapter may use those details internally and translates only specifically recognized conflicts. Unknown failures propagate unchanged.

This is an internal dependency-injection contract. The external OpenAPI/README contract remains unchanged.
