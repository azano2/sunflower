# Data Model: Concurrent Player Wallet Service

## Model Overview

```mermaid
erDiagram
  Player ||--o{ Wallet : owns
  Wallet ||--o{ Transaction : records
  IdempotencyRecord ||--o| Transaction : produces

  Player {
    string id PK
    string email UK
    string name
    datetime createdAt
  }
  Wallet {
    string id PK
    string playerId FK
    decimal balance "18,2; CHECK >= 0"
    string currency
    datetime updatedAt
  }
  Transaction {
    string id PK
    string walletId FK
    enum type
    decimal amount "18,2; CHECK > 0"
    string referenceId "bet/original transaction"
    string idempotencyKey FK_UK
    enum status
    json metadata "gameId for BET"
    datetime createdAt
  }
  IdempotencyRecord {
    string key PK "varchar 255"
    enum operation
    string playerId
    string currency
    string requestHash "SHA-256"
    enum status
    int httpStatus
    json responseBody
    datetime createdAt
    datetime completedAt
  }
```

## Existing Models Retained

### Player

No core schema change. `id` is the route identity. `email` remains unique. The idempotency record
stores `playerId` as request identity without a foreign key so a deterministic missing-player result
can be retained.

### Wallet

| Field       | Decision                                      |
| ----------- | --------------------------------------------- |
| `id`        | Existing CUID primary key.                    |
| `playerId`  | Existing foreign key to `Player`.             |
| `balance`   | `DECIMAL(18,2)`, default `0`, never negative. |
| `currency`  | Existing string code; exact case match.       |
| `updatedAt` | Existing write timestamp.                     |

Constraints/indexes:

- Existing unique `(playerId, currency)` remains the wallet identity.
- Add named `CHECK (balance >= 0)` as defense in depth.
- Do not constrain currency to `SC/GC`; those are current seed values, while wallet existence defines
  support.

### Transaction

The table is the immutable per-wallet ledger. Application code exposes create/read only; reversal is
a new entry.

| Field            | Decision                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `id`             | Existing CUID primary key and pagination tie-breaker.                                              |
| `walletId`       | Existing wallet foreign key.                                                                       |
| `type`           | Existing `DEPOSIT`, `WITHDRAWAL`, `BET`, `WIN`, `ROLLBACK`.                                        |
| `amount`         | Positive absolute `DECIMAL(18,2)`; sign comes from `type`.                                         |
| `referenceId`    | For `WIN`, referenced bet ID; for `ROLLBACK`, original transaction ID.                             |
| `idempotencyKey` | Required unique one-to-one link to the producing idempotency record for all new financial entries. |
| `status`         | `COMPLETED` for committed core entries. Original entries are not changed on rollback.              |
| `metadata`       | `{ "gameId": "..." }` for bets; non-critical extensibility only.                                   |
| `createdAt`      | Existing creation timestamp; paired with `id` for stable ordering.                                 |

Constraints/indexes added in SQL migration where Prisma schema lacks expression/partial-index support:

- `CHECK (amount > 0)`.
- Index `(walletId, createdAt DESC, id DESC)` for history.
- Partial unique index on `referenceId` where `type = 'WIN' AND status = 'COMPLETED'`.
- Bonus-only partial unique index on `referenceId` where `type = 'ROLLBACK' AND status = 'COMPLETED'`.

The current nullable unique `Transaction.idempotencyKey` is migrated to the relation after legacy
data assessment. The assignment database has no implemented wallet entries yet, so making it required
for newly generated transactions is safe; the migration should avoid assuming production data.

## New Model

### IdempotencyRecord

| Field          | Type / rule                                                   | Purpose                                                          |
| -------------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| `key`          | `VARCHAR(255)` primary key                                    | Globally unique assignment key.                                  |
| `operation`    | enum: `DEPOSIT`, `WITHDRAWAL`, `BET`, `WIN`, bonus `ROLLBACK` | Prevent cross-operation reuse.                                   |
| `playerId`     | string, no FK                                                 | Bind route identity, including missing-player responses.         |
| `currency`     | string                                                        | Bind wallet identity.                                            |
| `requestHash`  | 64-char hex                                                   | Bind normalized validated payload.                               |
| `status`       | `PROCESSING`, `COMPLETED`, `REJECTED`                         | Internal state; `PROCESSING` must never commit without a result. |
| `httpStatus`   | nullable integer until completion                             | Exact replay status.                                             |
| `responseBody` | nullable JSON until completion                                | Exact replay body.                                               |
| `createdAt`    | timestamp                                                     | Audit/retention basis.                                           |
| `completedAt`  | nullable timestamp                                            | Completion evidence.                                             |

Canonical hash input is a versioned serialization with fixed key order:

```text
v1 | operation | playerId | uppercase-preserved currency | amount fixed to 2 decimals |
operation-specific fields
```

Hashing reduces comparison size; the separate identity fields keep conflicts diagnosable without
logging request bodies. The service compares identity and hash, never trusts the hash alone for route
scope.

## Monetary Rules

- DTO contract remains JSON number to match README, but accepts at most two fractional digits.
- Convert the validated lexical/number representation immediately to Prisma `Decimal`; all database
  arithmetic is decimal arithmetic.
- Reject zero, negative, non-finite, over-precision, and values greater than
  `9999999999999999.99` before starting a financial transaction.
- Serialize responses using `toFixed(2)` strings.

## Invariants

1. `Wallet.balance >= 0` at every commit.
2. Each successful financial request creates exactly one `Transaction`.
3. Transaction core fields are not updated or deleted by application workflows.
4. Stored balance equals opening balance plus completed credits minus completed debits.
5. One idempotency key identifies one canonical request and one stored outcome.
6. One completed `WIN` may reference a given `BET`.
7. A transaction and its wallet belong to exactly one currency through the wallet relation.

## State Transitions

### Idempotency

```mermaid
stateDiagram-v2
  [*] --> PROCESSING: insert inside DB transaction
  PROCESSING --> COMPLETED: store success response
  PROCESSING --> REJECTED: store deterministic domain error
  PROCESSING --> [*]: transaction rollback; row disappears
  COMPLETED --> COMPLETED: exact replay
  REJECTED --> REJECTED: exact replay
```

### Wallet transaction

```mermaid
stateDiagram-v2
  [*] --> COMPLETED: financial DB transaction commits
  COMPLETED --> COMPLETED: immutable
  COMPLETED --> ROLLBACK_ENTRY: optional compensating entry references original
```

`ROLLBACK_ENTRY` is another completed `Transaction`; it is not a mutation of the original state.
