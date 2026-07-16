import { Injectable } from '@nestjs/common';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import { WalletQueryRepository } from './ports/wallet-query.repository';
import { walletErrors } from './wallet.errors';
import { formatMoney } from './wallet.money';
import type {
  PlayerWalletLookup,
  WalletAccount,
  WalletBalanceResult,
  WalletHistoryResult,
} from './wallet.types';

@Injectable()
export class WalletQueryService {
  constructor(
    private readonly repository: WalletQueryRepository,
    private readonly balanceCache: WalletBalanceCache,
  ) {}

  async getTransactions(
    playerId: string,
    currency: string,
    page: number,
    limit: number,
  ): Promise<WalletHistoryResult> {
    const wallet = requireWallet(await this.repository.findPlayerWallet(playerId, currency));
    const transactionPage = await this.repository.listTransactionPage(wallet.id, page, limit);
    return {
      transactions: transactionPage.entries.map((transaction) => ({
        id: transaction.id,
        type: transaction.type,
        amount: formatMoney(transaction.amount),
        status: transaction.status,
        ...(transaction.referenceId ? { referenceId: transaction.referenceId } : {}),
        createdAt: transaction.createdAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total: transactionPage.total,
        totalPages: Math.ceil(transactionPage.total / limit),
      },
    };
  }

  async getBalance(playerId: string, currency: string): Promise<WalletBalanceResult> {
    const cached = await this.balanceCache.read(playerId, currency);
    if (cached !== null) return { currency, balance: cached };
    const wallet = requireWallet(await this.repository.findPlayerWallet(playerId, currency));
    const balance = formatMoney(wallet.balance);
    await this.balanceCache.write(playerId, currency, balance);
    return { currency, balance };
  }
}

function requireWallet(lookup: PlayerWalletLookup): WalletAccount {
  if (!lookup.playerFound) throw walletErrors.playerNotFound();
  if (!lookup.wallet) throw walletErrors.walletNotFound();
  return lookup.wallet;
}
