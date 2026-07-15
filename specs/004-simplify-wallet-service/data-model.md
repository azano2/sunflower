# Data Model: Simplify Wallet Service

This feature makes no schema, migration, stored-data, or financial-state change. The authoritative
model below is preserved exactly.

## Player

- Identity and profile owner of wallets.
- One player may own multiple wallets.

## Wallet

- Unique by player and currency.
- Stores the current fixed-scale decimal balance projection.
- Balance remains non-negative at the database boundary.
- Related ledger rows remain the audit history.

## Transaction Ledger Entry

- Immutable record of `DEPOSIT`, `WITHDRAWAL`, `BET`, `WIN`, or `ROLLBACK`.
- Positive fixed-scale amount; transaction type defines the balance direction.
- Optional reference links a win or rollback to its original entry.
- Optional metadata retains the game identifier.
- Idempotency key remains unique.

## Idempotency Record

- Unique key bound to operation, player, currency, and canonical request hash.
- State remains `PROCESSING`, `COMPLETED`, or `REJECTED`.
- Stores the exact presented status and response body for replay.
- Claim, financial effect, ledger entry, and final outcome remain one transaction.

## Preserved State Transitions

```text
new request
  → PROCESSING claim
    → COMPLETED with exact success outcome
    → REJECTED with exact deterministic domain outcome
    → no durable record when the database transaction rolls back

completed financial entry
  → remains immutable
  → may be referenced by one valid WIN or one valid ROLLBACK where existing rules allow
```

## Refactor-Only Application Types

- `WalletMutationCoordinator` receives an existing mutation command and invokes one supplied
  operation-specific financial function within the existing transaction-scoped repository context.
- `WalletQueryService` reads existing wallet and ledger data and applies existing cache-aside policy.
- Neither type is persisted and neither changes entity relationships, constraints, or lifecycle.
