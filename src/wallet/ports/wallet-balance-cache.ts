/**
 * Fast-read cache for formatted wallet balances. Every method fails open: a cache problem may cost
 * a database read, never a wrong answer or a failed request. PostgreSQL stays the only authority —
 * the cache is populated from committed rows and dropped on every write.
 */
export abstract class WalletBalanceCache {
  /** Returns the cached balance, or null on a miss or any cache failure. */
  abstract read(playerId: string, currency: string): Promise<string | null>;

  /** Stores a balance just read from PostgreSQL, bounded by the configured TTL. */
  abstract write(playerId: string, currency: string, balance: string): Promise<void>;

  /** Drops the entry after a committed wallet effect so the next read refetches. */
  abstract invalidate(playerId: string, currency: string): Promise<void>;
}
