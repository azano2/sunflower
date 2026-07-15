# Data Model: Wallet Architecture Boundaries

No schema, migration, entity, relationship, validation, or state-transition change is permitted.

The existing `Player`, `Wallet`, `Transaction`, and `IdempotencyRecord` models remain authoritative. The new persistence contract returns small application records containing only fields required by wallet decisions. Prisma-generated models and database error metadata remain inside infrastructure.

## Application Records

- `WalletAccount`: wallet identifier, player identifier, currency, and exact decimal balance.
- `WalletLedgerEntry`: transaction identifier, wallet identifier, type, status, amount, and required references.
- `TransactionPage`: ordered ledger entries and total count.

All money remains fixed-scale decimal internally and a fixed two-decimal string at the HTTP boundary.
