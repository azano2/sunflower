import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { formatMoney } from './wallet.money';
import { walletErrors } from './wallet.errors';
import type { BalanceResponse, HistoryResponse } from './wallet.types';
import { findWallet, listTransactions, playerExists, type WalletAccount } from './wallet.queries';
import { presentBalance, presentHistory } from './wallet-operation-results';

@Injectable()
export class WalletQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async getTransactions(
    playerId: string,
    currency: string,
    page: number,
    limit: number,
  ): Promise<HistoryResponse> {
    const wallet = await this.requireWallet(playerId, currency);
    // One snapshot, so the page and its total cannot disagree with each other.
    const transactionPage = await this.prisma.$transaction((transaction) =>
      listTransactions(transaction, wallet.id, page, limit),
    );
    return presentHistory(transactionPage.entries, page, limit, transactionPage.total);
  }

  /** Reads the authoritative row directly, so a read started after a commit observes it. */
  async getBalance(playerId: string, currency: string): Promise<BalanceResponse> {
    const wallet = await this.requireWallet(playerId, currency);
    return presentBalance(currency, formatMoney(wallet.balance));
  }

  private async requireWallet(playerId: string, currency: string): Promise<WalletAccount> {
    if (!(await playerExists(this.prisma, playerId))) throw walletErrors.playerNotFound();
    const wallet = await findWallet(this.prisma, playerId, currency);
    if (!wallet) throw walletErrors.walletNotFound();
    return wallet;
  }
}
