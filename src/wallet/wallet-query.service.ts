import { Inject, Injectable } from '@nestjs/common';
import { formatMoney } from './wallet.money';
import { walletErrors } from './wallet.errors';
import type { WalletQueryResult } from './wallet.types';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import { WalletRepository } from './ports/wallet-repository';
import {
  transactionHistorySuccess,
  walletBalanceSuccess,
  walletFailure,
} from './wallet-operation-results';

@Injectable()
export class WalletQueryService {
  constructor(
    @Inject(WalletRepository) private readonly repository: WalletRepository,
    private readonly balanceCache: WalletBalanceCache,
  ) {}

  async getTransactions(
    playerId: string,
    currency: string,
    page: number,
    limit: number,
  ): Promise<WalletQueryResult> {
    if (!(await this.repository.playerExists(playerId))) {
      return walletFailure(walletErrors.playerNotFound());
    }
    const wallet = await this.repository.findWallet(playerId, currency);
    if (!wallet) return walletFailure(walletErrors.walletNotFound());

    const transactionPage = await this.repository.listTransactions(wallet.id, page, limit);
    return transactionHistorySuccess(transactionPage.entries, page, limit, transactionPage.total);
  }

  async getBalance(playerId: string, currency: string): Promise<WalletQueryResult> {
    const cacheKey = { playerId, currency };
    const cachedBalance = await this.balanceCache.get(cacheKey);
    if (cachedBalance !== null) return walletBalanceSuccess(currency, cachedBalance);

    if (!(await this.repository.playerExists(playerId))) {
      return walletFailure(walletErrors.playerNotFound());
    }
    const wallet = await this.repository.findWallet(playerId, currency);
    if (!wallet) return walletFailure(walletErrors.walletNotFound());

    const balance = formatMoney(wallet.balance);
    await this.balanceCache.put(cacheKey, balance);
    return walletBalanceSuccess(currency, balance);
  }
}
