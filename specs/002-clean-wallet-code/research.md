# Research: Clean Wallet Code

## Decision: Use Nest's built-in logger levels

**Rationale**: The existing framework already provides contextual `log`, `warn`, and `error`
methods. Structured event objects preserve machine-readable metadata, and severity can be selected
without another dependency.

**Alternatives considered**: A third-party logging package was rejected because the requested
change does not require transports, redaction pipelines, or distributed tracing.

**Primary reference**: [NestJS Logger documentation](https://docs.nestjs.com/techniques/logger)

## Decision: Retain dependency-injected ports only at infrastructure boundaries

**Rationale**: Cache and rate limiting already need substitutable ports. Pure response formatting
and environment parsing do not need lifecycle, state, or substitution, so functions are simpler.

**Alternatives considered**: Response-factory and configuration-service classes were rejected as
ceremony for stateless deterministic behavior.

**Primary reference**: [NestJS custom providers](https://docs.nestjs.com/fundamentals/custom-providers)

## Decision: Treat the existing tests as characterization evidence

**Rationale**: The user explicitly forbids changing tests. This is a behavior-preserving refactor,
so existing contract, integration, concurrency, and unit coverage provides the acceptance gate.

**Alternatives considered**: New logger-level tests were not added because any test-file write would
violate the explicit constraint; build and unchanged-suite evidence are used instead.
