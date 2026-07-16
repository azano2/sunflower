import { Prisma } from '@prisma/client';
import type { Decimal } from 'decimal.js';
import type { PrismaService } from '../prisma/prisma.service';
import { walletErrors } from './wallet.errors';
import type { MoneyAmount } from './wallet.money';
import type { TransactionStatus, TransactionType } from './wallet.types';

/**
 * Every query takes its client first so a caller inside `$transaction` passes the transaction and a
 * caller outside it passes the pooled service. There is no transaction-scoped rebinding to forget.
 */
export type WalletClient = PrismaService | Prisma.TransactionClient;

export interface WalletAccount {
  id: string;
  playerId: string;
  currency: string;
  balance: Decimal;
}

export interface WalletLedgerEntry {
  id: string;
  walletId: string;
  type: TransactionType;
  status: TransactionStatus;
  amount: Decimal;
  referenceId: string | null;
  createdAt: Date;
}

export interface LockedWalletTransaction {
  id: string;
  walletId: string;
  type: TransactionType;
  status: TransactionStatus;
}

export interface ReversibleWalletTransaction extends LockedWalletTransaction {
  amount: Decimal;
  playerId: string;
  currency: string;
}

export interface AppendWalletTransaction {
  walletId: string;
  type: TransactionType;
  amount: MoneyAmount;
  idempotencyKey: string;
  referenceId?: string;
  gameId?: string;
}

export interface TransactionPage {
  entries: WalletLedgerEntry[];
  total: number;
}

interface UpdatedBalance {
  balance: Prisma.Decimal;
}

export async function playerExists(client: WalletClient, playerId: string): Promise<boolean> {
  const player = await client.player.findUnique({ where: { id: playerId }, select: { id: true } });
  return player !== null;
}

export function findWallet(
  client: WalletClient,
  playerId: string,
  currency: string,
): Promise<WalletAccount | null> {
  return client.wallet.findUnique({ where: { playerId_currency: { playerId, currency } } });
}

export async function findTransactionCurrency(
  client: WalletClient,
  transactionId: string,
): Promise<string | null> {
  const transaction = await client.transaction.findUnique({
    where: { id: transactionId },
    select: { wallet: { select: { currency: true } } },
  });
  return transaction?.wallet.currency ?? null;
}

export async function listTransactions(
  client: WalletClient,
  walletId: string,
  page: number,
  limit: number,
): Promise<TransactionPage> {
  const total = await client.transaction.count({ where: { walletId } });
  const entries = await client.transaction.findMany({
    where: { walletId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * limit,
    take: limit,
  });
  return { total, entries };
}

export async function creditBalance(
  client: WalletClient,
  walletId: string,
  amount: MoneyAmount,
): Promise<Decimal> {
  const wallet = await client.wallet.update({
    where: { id: walletId },
    data: { balance: { increment: amount.decimal() } },
  });
  return wallet.balance;
}

/**
 * The debit linearization point. At READ COMMITTED a competing updater waits for this row lock and
 * then re-evaluates `balance >= amount` against the committed row, so exactly one of two racing
 * debits can succeed. No application-side read-then-write participates in the guarantee.
 */
export async function debitBalanceIfSufficient(
  client: WalletClient,
  walletId: string,
  amount: MoneyAmount,
): Promise<Decimal | null> {
  const updated = await client.$queryRaw<UpdatedBalance[]>`
    UPDATE "Wallet"
    SET "balance" = "balance" - ${amount.decimal()}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${walletId} AND "balance" >= ${amount.decimal()}
    RETURNING "balance"
  `;
  return updated[0]?.balance ?? null;
}

export async function lockTransaction(
  client: WalletClient,
  transactionId: string,
): Promise<LockedWalletTransaction | null> {
  const rows = await client.$queryRaw<LockedWalletTransaction[]>`
    SELECT "id", "walletId", "type", "status"
    FROM "Transaction"
    WHERE "id" = ${transactionId}
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

/**
 * `FOR UPDATE OF original` locks only the ledger row, never the joined wallet. Locking both here
 * would add a Wallet -> Transaction edge and make a deadlock with the debit path reachable.
 */
export async function lockReversibleTransaction(
  client: WalletClient,
  transactionId: string,
): Promise<ReversibleWalletTransaction | null> {
  const rows = await client.$queryRaw<ReversibleWalletTransaction[]>`
    SELECT original."id", original."walletId", original."type",
           original."status", original."amount", wallet."playerId", wallet."currency"
    FROM "Transaction" AS original
    JOIN "Wallet" AS wallet ON wallet."id" = original."walletId"
    WHERE original."id" = ${transactionId}
    FOR UPDATE OF original
  `;
  return rows[0] ?? null;
}

export function hasCompletedWin(client: WalletClient, betTransactionId: string): Promise<boolean> {
  return hasCompletedReference(client, betTransactionId, 'WIN');
}

export function hasCompletedRollback(
  client: WalletClient,
  transactionId: string,
): Promise<boolean> {
  return hasCompletedReference(client, transactionId, 'ROLLBACK');
}

export async function appendTransaction(
  client: WalletClient,
  input: AppendWalletTransaction,
): Promise<WalletLedgerEntry> {
  try {
    return await client.transaction.create({
      data: {
        walletId: input.walletId,
        type: input.type,
        amount: input.amount.decimal(),
        idempotencyKey: input.idempotencyKey,
        referenceId: input.referenceId,
        metadata: input.gameId ? { gameId: input.gameId } : undefined,
      },
    });
  } catch (error) {
    if (!isCompletedWinConflict(error, input)) throw error;
    throw walletErrors.betAlreadySettled(error);
  }
}

async function hasCompletedReference(
  client: WalletClient,
  referenceId: string,
  type: 'WIN' | 'ROLLBACK',
): Promise<boolean> {
  const transaction = await client.transaction.findFirst({
    where: { referenceId, type, status: 'COMPLETED' },
    select: { id: true },
  });
  return transaction !== null;
}

function isCompletedWinConflict(error: unknown, input: AppendWalletTransaction): boolean {
  if (input.type !== 'WIN') return false;
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  return Array.isArray(target) && target.map(String).includes('referenceId');
}
