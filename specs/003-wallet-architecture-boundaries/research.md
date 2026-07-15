# Research: Wallet Architecture Boundaries and Error Handling

## Decision: Add one wallet-specific repository boundary

**Rationale**: `WalletService` currently owns use-case sequencing plus Prisma queries, PostgreSQL locks, raw conditional updates, generated database types, and Prisma error metadata. Fowler describes Repository as worthwhile when query construction is substantial and separation from persistence improves the domain-facing API. The contract will expose wallet operations rather than table CRUD.

**Alternatives considered**: Keeping direct Prisma access preserves fewer files but leaves demonstrated responsibility mixing. A generic repository or full clean-architecture layer stack adds ceremony without a requirement.

**References**: [Repository](https://martinfowler.com/eaaCatalog/repository.html), [Presentation Domain Data Layering](https://martinfowler.com/bliki/PresentationDomainDataLayering.html)

## Decision: Preserve specialized raw SQL in the Prisma adapter

**Rationale**: Conditional debit, row locking, and transaction-local lock timeout depend on PostgreSQL semantics not expressed as clearly by the ORM. Prisma supports tagged raw queries inside transactions and escapes interpolated values.

**Alternatives considered**: Application-side balance checks are race-prone. Replacing all SQL with ORM calls would weaken or obscure current concurrency guarantees.

**References**: [Prisma raw queries](https://www.prisma.io/docs/orm/prisma-client/using-raw-sql/raw-queries), [Prisma transactions](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)

## Decision: Catch only for recovery or boundary translation

**Rationale**: JavaScript catches all thrown values. A catch that owns one failure must discriminate it and rethrow anything else unchanged. Nest exception filters already provide the transport error boundary, and locally caught failures bypass filters.

**Alternatives considered**: Catch/log/rethrow duplicates logs. Broad conversion of unknown errors loses identity and can conceal defects.

**References**: [MDN try/catch](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/try...catch), [Nest exception filters](https://docs.nestjs.com/exception-filters), [Nest request lifecycle](https://docs.nestjs.com/faq/request-lifecycle), [Node errors](https://nodejs.org/api/errors.html)

## Decision: Use Nest custom providers only for real runtime boundaries

**Rationale**: Constructor injection makes construction explicit and allows the module to bind the application-owned repository token to the Prisma adapter. Pure response and value functions remain plain code.

**Alternatives considered**: Manual service location and a second DI library obscure ownership. Request-scoped providers add cost with no request-local mutable state.

**Reference**: [Nest custom providers](https://docs.nestjs.com/fundamentals/custom-providers)

## Decision: Preserve existing tests and add separate focused suites

**Rationale**: The current 119 tests characterize public, persistence, idempotency, concurrency, rollback, cache, rate-limit, and logging behavior. New tests will target repository translation and dependency enforcement without rewriting existing evidence.

**Alternatives considered**: Migrating existing tests to mocks would reduce confidence in real database guarantees.
