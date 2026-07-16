import type { PlayerWalletLookup, WalletTransactionPage } from '../wallet.types';

export abstract class WalletQueryRepository {
  abstract findPlayerWallet(playerId: string, currency: string): Promise<PlayerWalletLookup>;
  abstract listTransactionPage(
    walletId: string,
    page: number,
    limit: number,
  ): Promise<WalletTransactionPage>;
}
