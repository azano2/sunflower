import { Injectable, Logger } from '@nestjs/common';
import { WalletBalanceCache, WalletBalanceCacheKey } from '../../ports/wallet-balance-cache';
import { RedisConnection } from './redis-connection';
import { positiveIntegerFromEnvironment } from '../../../common/configuration/positive-integer-configuration';

const FIXED_BALANCE = /^(?:0|[1-9]\d{0,15})\.\d{2}$/;

@Injectable()
export class RedisWalletBalanceCache extends WalletBalanceCache {
  private readonly logger = new Logger(RedisWalletBalanceCache.name);
  private readonly prefix = process.env.WALLET_REDIS_KEY_PREFIX ?? 'wallet';

  constructor(private readonly connection: RedisConnection) {
    super();
  }

  async get(key: WalletBalanceCacheKey): Promise<string | null> {
    try {
      const balance = await this.connection.execute((client) => client.get(this.redisKey(key)));
      if (balance === null || FIXED_BALANCE.test(balance)) return balance;
      await this.invalidate(key);
      return null;
    } catch {
      this.logDegradation('read_fallback');
      return null;
    }
  }

  async put(key: WalletBalanceCacheKey, balance: string): Promise<void> {
    if (!FIXED_BALANCE.test(balance)) return;
    try {
      await this.connection.execute((client) =>
        client.set(this.redisKey(key), balance, 'EX', this.ttlSeconds()),
      );
    } catch {
      this.logDegradation('write_skipped');
    }
  }

  async invalidate(key: WalletBalanceCacheKey): Promise<void> {
    try {
      await this.connection.execute((client) => client.del(this.redisKey(key)));
    } catch {
      this.logDegradation('invalidation_skipped');
    }
  }

  private redisKey(key: WalletBalanceCacheKey): string {
    return `${this.prefix}:balance:v1:${key.playerId}:${key.currency}`;
  }

  private ttlSeconds(): number {
    return positiveIntegerFromEnvironment('WALLET_BALANCE_CACHE_TTL_SECONDS', 30);
  }

  private logDegradation(outcome: string): void {
    this.logger.warn({ event: 'wallet_balance_cache_degraded', outcome });
  }
}
