# Behavior Preservation Contract

The refactor is accepted only if all entries remain unchanged.

## Public HTTP Contract

- Every existing wallet route, authentication requirement, validation rule, header, status code,
  response body, pagination shape, money formatting rule, and error envelope is preserved.
- No endpoint is added, removed, or renamed.

## Mutation Contract

- Deposit credits once and appends one `DEPOSIT` entry.
- Withdrawal and bet debit only when sufficient funds exist and append one corresponding entry.
- Win accepts only one valid completed bet for the same wallet and appends one linked `WIN` entry.
- Rollback preserves ownership, eligibility, settlement, balance, and single-compensation rules and
  appends one linked `ROLLBACK` entry without rewriting the original.

## Atomicity and Concurrency Contract

- Idempotency claim, balance effect, ledger entry, settlement link, and exact stored outcome commit
  or roll back together.
- Conditional debit remains the non-negative balance linearization point.
- Reference locks and uniqueness constraints retain one-win and one-rollback guarantees.
- Multiple service instances remain safe through shared PostgreSQL coordination.

## Idempotency Contract

- Exact duplicates replay the exact stored result without repeating work or consuming new quota.
- Changed content under one key remains a conflict.
- Concurrent claim races, deterministic rejection replay, and ambiguous transaction outcome recovery
  remain unchanged.

## Derived Infrastructure Contract

- Rate limiting occurs after stored-outcome lookup and before first execution exactly as today.
- Redis failure degradation remains unchanged.
- Balance reads retain cache-aside behavior.
- Successful mutations invalidate after committed execution; failed outcomes do not invalidate.
- Unexpected cache substitute failures retain their current propagation scope.

## Structural Contract

- `WalletService` owns mutation use cases and financial rules.
- `WalletMutationCoordinator` owns the existing mutation execution envelope.
- `WalletQueryService` owns history and balance queries.
- `WalletIdempotencyExecutor` remains the unchanged transaction/idempotency owner.
- Tests call the idempotency owner directly rather than through a production wallet-service
  pass-through.
