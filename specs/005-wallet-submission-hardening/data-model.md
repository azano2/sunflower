# Data Model: Wallet Submission Hardening

## Persistence impact

No schema or migration change is planned. Existing `Player`, `Wallet`, `Transaction`, and
`IdempotencyRecord` rows remain compatible. PostgreSQL continues to enforce non-negative balances,
positive transaction amounts, global idempotency keys, one completed win per bet, and one completed
rollback per original transaction.

## MoneyAmount value object

| Field            | Meaning                         | Rule                                  |
| ---------------- | ------------------------------- | ------------------------------------- |
| decimal value    | Exact positive wallet amount    | Derived from normalized integer cents |
| serialized value | Canonical API/idempotency text  | Always fixed to two decimals          |
| public maximum   | Largest accepted command amount | `1,000,000,000.00`                    |

Validation rules:

- Input is a JSON number under the supplied API contract.
- Input is finite and greater than zero.
- Input has at most two meaningful fractional digits.
- Input is no greater than the public maximum.
- Normalized cents are integral before the value object is constructed.
- No balance calculation uses JavaScript binary arithmetic.

## Wallet

No field change. `balance` remains `DECIMAL(18,2)` because stored balances can exceed one individual
command's public maximum through multiple credits. `updatedAt` remains maintained by wallet updates.

## Transaction ledger

No field change. Every successful command appends one positive absolute amount; type determines sign.
The ledger remains immutable. Rollback continues to append a compensating `ROLLBACK` entry.

## IdempotencyRecord

No field change. Canonical amount text now reflects the narrowed exact public range. Existing keys
remain valid because ordinary amounts serialize identically. Key, identity hash, status, HTTP status,
and response body continue to commit with the wallet effect.

State transitions remain:

```text
absent -> PROCESSING -> COMPLETED
                    -> REJECTED
```

`PROCESSING` is claimed inside the same transaction and is not left durably visible after rollback.

## Balance observation

The Redis balance representation is removed. `GET /balance` reads the authoritative wallet row and
formats its decimal balance. There is no cache state transition or invalidation contract.

## Application-owned types

Application command/result types own these stable string unions rather than importing ORM-generated
enums:

- Operation: `DEPOSIT | WITHDRAWAL | BET | WIN | ROLLBACK`
- Transaction type: `DEPOSIT | WITHDRAWAL | BET | WIN | ROLLBACK`
- Transaction status: `COMPLETED | ROLLED_BACK`

The Prisma adapter accepts and returns structurally compatible persisted values at its boundary.
