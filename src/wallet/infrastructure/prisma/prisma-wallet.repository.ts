import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Decimal } from 'decimal.js';
import { PrismaService } from '../../../prisma/prisma.service';
import { walletErrors } from '../../wallet.errors';
import type { MoneyAmount } from '../../wallet.money';
import {
  WalletRepository,
  type AppendWalletTransaction,
  type LockedWalletTransaction,
  type ReversibleWalletTransaction,
  type TransactionPage,
  type WalletAccount,
  type WalletLedgerEntry,
} from '../../ports/wallet-repository';

interface UpdatedBalance {
  balance: Prisma.Decimal;
}

type WalletDatabaseClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class PrismaWalletRepository extends WalletRepository {
  constructor(@Inject(PrismaService) private readonly client: WalletDatabaseClient) {
    super();
  }

  forTransaction(transaction: Prisma.TransactionClient): PrismaWalletRepository {
    return new PrismaWalletRepository(transaction);
  }

  async playerExists(playerId: string): Promise<boolean> {
    const player = await this.client.player.findUnique({
      where: { id: playerId },
      select: { id: true },
    });
    return player !== null;
  }

  findWallet(playerId: string, currency: string): Promise<WalletAccount | null> {
    return this.client.wallet.findUnique({
      where: { playerId_currency: { playerId, currency } },
    });
  }

  async findTransactionCurrency(transactionId: string): Promise<string | null> {
    const transaction = await this.client.transaction.findUnique({
      where: { id: transactionId },
      select: { wallet: { select: { currency: true } } },
    });
    return transaction?.wallet.currency ?? null;
  }

  async listTransactions(walletId: string, page: number, limit: number): Promise<TransactionPage> {
    const offset = (page - 1) * limit;
    const readPage = async (client: WalletDatabaseClient): Promise<TransactionPage> => {
      const total = await client.transaction.count({ where: { walletId } });
      const entries = await client.transaction.findMany({
        where: { walletId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      });
      return { total, entries };
    };

    if (!('$transaction' in this.client)) return readPage(this.client);
    return this.client.$transaction((transaction) => readPage(transaction));
  }

  async creditBalance(walletId: string, amount: MoneyAmount): Promise<Decimal> {
    const wallet = await this.client.wallet.update({
      where: { id: walletId },
      data: { balance: { increment: amount.decimal() } },
    });
    return wallet.balance;
  }

  async debitBalanceIfSufficient(walletId: string, amount: MoneyAmount): Promise<Decimal | null> {
    const updated = await this.client.$queryRaw<UpdatedBalance[]>`
      UPDATE "Wallet"
      SET "balance" = "balance" - ${amount.decimal()}, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${walletId} AND "balance" >= ${amount.decimal()}
      RETURNING "balance"
    `;
    return updated[0]?.balance ?? null;
  }

  async lockTransaction(transactionId: string): Promise<LockedWalletTransaction | null> {
    const rows = await this.client.$queryRaw<LockedWalletTransaction[]>`
      SELECT "id", "walletId", "type", "status"
      FROM "Transaction"
      WHERE "id" = ${transactionId}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async lockReversibleTransaction(
    transactionId: string,
  ): Promise<ReversibleWalletTransaction | null> {
    const rows = await this.client.$queryRaw<ReversibleWalletTransaction[]>`
      SELECT original."id", original."walletId", original."type",
             original."status", original."amount", wallet."playerId", wallet."currency"
      FROM "Transaction" AS original
      JOIN "Wallet" AS wallet ON wallet."id" = original."walletId"
      WHERE original."id" = ${transactionId}
      FOR UPDATE OF original
    `;
    return rows[0] ?? null;
  }

  hasCompletedWin(betTransactionId: string): Promise<boolean> {
    return this.hasCompletedReference(betTransactionId, 'WIN');
  }

  hasCompletedRollback(transactionId: string): Promise<boolean> {
    return this.hasCompletedReference(transactionId, 'ROLLBACK');
  }

  async appendTransaction(input: AppendWalletTransaction): Promise<WalletLedgerEntry> {
    try {
      return await this.client.transaction.create({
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
      if (!this.isCompletedWinConflict(error, input)) throw error;
      throw walletErrors.betAlreadySettled(error);
    }
  }

  private async hasCompletedReference(
    referenceId: string,
    type: 'WIN' | 'ROLLBACK',
  ): Promise<boolean> {
    const transaction = await this.client.transaction.findFirst({
      where: { referenceId, type, status: 'COMPLETED' },
      select: { id: true },
    });
    return transaction !== null;
  }

  private isCompletedWinConflict(error: unknown, input: AppendWalletTransaction): boolean {
    if (input.type !== 'WIN') return false;
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      return false;
    }
    const target = (error.meta as { target?: unknown } | undefined)?.target;
    return Array.isArray(target) && target.map(String).includes('referenceId');
  }
}
