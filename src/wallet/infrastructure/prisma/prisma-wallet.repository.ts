import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Decimal } from 'decimal.js';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AmbiguousWalletTransactionError,
  IdempotencyClaimConflictError,
  InvalidStoredWalletCommandError,
  WalletCommandRepository,
  type StoredWalletCommand,
  type WalletTransactionRepository,
} from '../../ports/wallet-command.repository';
import { WalletQueryRepository } from '../../ports/wallet-query.repository';
import { walletConfiguration } from '../../wallet.config';
import { isWalletErrorCode } from '../../wallet.errors';
import type { MoneyAmount } from '../../wallet.money';
import type {
  AppendWalletTransaction,
  LockedWalletTransaction,
  PlayerWalletLookup,
  RequestIdentity,
  ReversibleWalletTransaction,
  StoredWalletCommandResult,
  TransactionType,
  WalletLedgerEntry,
  WalletTransactionPage,
} from '../../wallet.types';

type PrismaWalletClient = PrismaService | Prisma.TransactionClient;

interface UpdatedBalance {
  balance: Prisma.Decimal;
}

@Injectable()
export class PrismaWalletRepository implements WalletCommandRepository, WalletQueryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findStoredCommand(key: string): Promise<StoredWalletCommand | null> {
    const record = await this.prisma.idempotencyRecord.findUnique({ where: { key } });
    if (!record) return null;
    if (!record.result) throw new InvalidStoredWalletCommandError();
    return {
      identity: {
        operation: record.operation,
        playerId: record.playerId,
        currency: record.currency,
        requestHash: record.requestHash,
      },
      result: parseStoredResult(record.result),
    };
  }

  async findTransactionCurrency(transactionId: string): Promise<string | null> {
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
      select: { wallet: { select: { currency: true } } },
    });
    return transaction?.wallet.currency ?? null;
  }

  findPlayerWallet(playerId: string, currency: string): Promise<PlayerWalletLookup> {
    return findPlayerWallet(this.prisma, playerId, currency);
  }

  async listTransactionPage(
    walletId: string,
    page: number,
    limit: number,
  ): Promise<WalletTransactionPage> {
    const [total, entries] = await this.prisma.$transaction([
      this.prisma.transaction.count({ where: { walletId } }),
      this.prisma.transaction.findMany({
        where: { walletId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { total, entries };
  }

  async executeAtomically<T>(
    work: (transaction: WalletTransactionRepository) => Promise<T>,
  ): Promise<T> {
    const configuration = walletConfiguration();
    try {
      return await this.prisma.$transaction(
        async (client) => {
          await configureLockTimeout(client, configuration.lockTimeoutMs);
          return work(new PrismaWalletTransactionRepository(client));
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: configuration.transactionMaxWaitMs,
          timeout: configuration.transactionTimeoutMs,
        },
      );
    } catch (error) {
      if (isIdempotencyClaimConflict(error)) throw new IdempotencyClaimConflictError();
      if (isAmbiguousTransactionFailure(error)) {
        throw new AmbiguousWalletTransactionError(error);
      }
      throw error;
    }
  }
}

class PrismaWalletTransactionRepository implements WalletTransactionRepository {
  constructor(private readonly client: Prisma.TransactionClient) {}

  async claimIdempotencyKey(key: string, identity: RequestIdentity): Promise<void> {
    await this.client.idempotencyRecord.create({
      data: { key, ...identity, status: 'PROCESSING' },
    });
  }

  async storeCommandResult(key: string, result: StoredWalletCommandResult): Promise<void> {
    await this.client.idempotencyRecord.update({
      where: { key },
      data: {
        status: result.kind === 'success' ? 'COMPLETED' : 'REJECTED',
        result: result as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
  }

  findPlayerWallet(playerId: string, currency: string): Promise<PlayerWalletLookup> {
    return findPlayerWallet(this.client, playerId, currency);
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

  async findCompletedReferenceTypes(referenceId: string): Promise<Set<TransactionType>> {
    const references = await this.client.transaction.findMany({
      where: { referenceId, status: 'COMPLETED', type: { in: ['WIN', 'ROLLBACK'] } },
      select: { type: true },
    });
    return new Set(references.map((reference) => reference.type));
  }

  appendTransaction(input: AppendWalletTransaction): Promise<WalletLedgerEntry> {
    return this.client.transaction.create({
      data: {
        walletId: input.walletId,
        type: input.type,
        amount: input.amount.decimal(),
        idempotencyKey: input.idempotencyKey,
        referenceId: input.referenceId,
        metadata: input.gameId ? { gameId: input.gameId } : undefined,
      },
    });
  }
}

async function findPlayerWallet(
  client: PrismaWalletClient,
  playerId: string,
  currency: string,
): Promise<PlayerWalletLookup> {
  const player = await client.player.findUnique({
    where: { id: playerId },
    select: { wallets: { where: { currency } } },
  });
  return { playerFound: player !== null, wallet: player?.wallets[0] ?? null };
}

function configureLockTimeout(
  transaction: Prisma.TransactionClient,
  milliseconds: number,
): Promise<unknown> {
  return transaction.$queryRaw`
    SELECT set_config('lock_timeout', ${`${milliseconds}ms`}, true)
  `;
}

function parseStoredResult(value: Prisma.JsonValue): StoredWalletCommandResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidStoredWalletCommandError();
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.kind === 'success' && isObject(candidate.result)) {
    return candidate as unknown as StoredWalletCommandResult;
  }
  if (candidate.kind === 'rejection' && isStoredError(candidate.error)) {
    return candidate as unknown as StoredWalletCommandResult;
  }
  throw new InvalidStoredWalletCommandError();
}

function isStoredError(value: unknown): boolean {
  if (!isObject(value)) return false;
  return isWalletErrorCode(value.code) && typeof value.message === 'string';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isIdempotencyClaimConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const metadata = error.meta as { modelName?: unknown; target?: unknown } | undefined;
  const target = Array.isArray(metadata?.target) ? metadata.target.map(String) : [];
  return metadata?.modelName === 'IdempotencyRecord' || target.includes('key');
}

function isAmbiguousTransactionFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (['P2002', 'P2028', 'P2034'].includes(error.code)) return true;
  if (error.code !== 'P2010') return false;
  const databaseCode = (error.meta as { code?: unknown } | undefined)?.code;
  return ['55P03', '40001', '40P01'].includes(String(databaseCode));
}
