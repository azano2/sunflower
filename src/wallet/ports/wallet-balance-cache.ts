export interface WalletBalanceCacheKey {
  playerId: string;
  currency: string;
}

export abstract class WalletBalanceCache {
  abstract get(key: WalletBalanceCacheKey): Promise<string | null>;
  abstract put(key: WalletBalanceCacheKey, balance: string): Promise<void>;
  abstract invalidate(key: WalletBalanceCacheKey): Promise<void>;
}
