-- CreateEnum
CREATE TYPE "WalletOperation" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'BET', 'WIN', 'ROLLBACK');

-- CreateEnum
CREATE TYPE "IdempotencyStatus" AS ENUM ('PROCESSING', 'COMPLETED', 'REJECTED');

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "key" VARCHAR(255) NOT NULL,
    "operation" "WalletOperation" NOT NULL,
    "playerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "status" "IdempotencyStatus" NOT NULL,
    "httpStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("key")
);

-- Preserve legacy transaction rows while making new keys relational.
UPDATE "Transaction"
SET "idempotencyKey" = NULL
WHERE "idempotencyKey" IS NOT NULL;

ALTER TABLE "Transaction"
ALTER COLUMN "idempotencyKey" TYPE VARCHAR(255);

-- Financial invariant backstops.
ALTER TABLE "Wallet"
ADD CONSTRAINT "Wallet_balance_nonnegative_check" CHECK ("balance" >= 0);

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_amount_positive_check" CHECK ("amount" > 0);

-- Deterministic history and one completed settlement per bet.
CREATE INDEX "Transaction_walletId_createdAt_id_idx"
ON "Transaction"("walletId", "createdAt" DESC, "id" DESC);

CREATE UNIQUE INDEX "Transaction_completed_win_reference_key"
ON "Transaction"("referenceId")
WHERE "type" = 'WIN' AND "status" = 'COMPLETED';

CREATE INDEX "IdempotencyRecord_playerId_currency_idx"
ON "IdempotencyRecord"("playerId", "currency");

ALTER TABLE "Transaction"
ADD CONSTRAINT "Transaction_idempotencyKey_fkey"
FOREIGN KEY ("idempotencyKey") REFERENCES "IdempotencyRecord"("key")
ON DELETE RESTRICT ON UPDATE CASCADE;
