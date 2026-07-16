import { Injectable, Logger } from '@nestjs/common';
import { WalletBalanceCache } from '../../ports/wallet-balance-cache';
import { RedisConnection } from './redis-connection';
import { walletConfiguration } from '../../wallet.config';

/**
 * Cache-aside balance cache: reads populate it from PostgreSQL, every committed wallet effect
 * requests invalidation, and every cache write has a TTL. A lost invalidation or delayed cache miss
 * can still expose a stale display value; any Redis error degrades to a database read.
 */
@Injectable()
export class RedisWalletBalanceCache extends WalletBalanceCache {
  private readonly logger = new Logger(RedisWalletBalanceCache.name);

  constructor(private readonly connection: RedisConnection) {
    super();
  }

  async read(playerId: string, currency: string): Promise<string | null> {
    try {
      return await this.connection.execute((client) => client.get(this.key(playerId, currency)));
    } catch {
      this.logDegraded('read');
      return null;
    }
  }

  async write(playerId: string, currency: string, balance: string): Promise<void> {
    const timeToLiveMs = walletConfiguration().balanceCacheTtlMs;
    try {
      await this.connection.execute((client) =>
        client.set(this.key(playerId, currency), balance, 'PX', timeToLiveMs),
      );
    } catch {
      this.logDegraded('write');
    }
  }

  async invalidate(playerId: string, currency: string): Promise<void> {
    try {
      await this.connection.execute((client) => client.del(this.key(playerId, currency)));
    } catch {
      this.logDegraded('invalidate');
    }
  }

  private key(playerId: string, currency: string): string {
    return `${walletConfiguration().redisKeyPrefix}:balance:v1:${playerId}:${currency}`;
  }

  private logDegraded(operation: string): void {
    this.logger.warn({ event: 'wallet_balance_cache_degraded', operation, outcome: 'fail_open' });
  }
}
