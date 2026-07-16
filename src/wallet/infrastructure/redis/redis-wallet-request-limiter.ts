import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { walletErrors } from '../../wallet.errors';
import {
  WalletRequestLimitContext,
  WalletRequestLimiter,
} from '../../ports/wallet-request-limiter';
import { RedisConnection } from './redis-connection';
import { walletConfiguration, type WalletConfiguration } from '../../wallet.config';

const INCREMENT_LIMITS = `
local playerCount = redis.call('INCR', KEYS[1])
if playerCount == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ipCount = redis.call('INCR', KEYS[2])
if ipCount == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[1]) end
local playerTtl = redis.call('PTTL', KEYS[1])
local ipTtl = redis.call('PTTL', KEYS[2])
return { playerCount, ipCount, math.max(playerTtl, ipTtl) }
`;

interface RateLimitResult {
  playerCount: number;
  ipCount: number;
  retryAfterMilliseconds: number;
}

@Injectable()
export class RedisWalletRequestLimiter extends WalletRequestLimiter {
  private readonly logger = new Logger(RedisWalletRequestLimiter.name);

  constructor(private readonly connection: RedisConnection) {
    super();
  }

  async assertAllowed(context: WalletRequestLimitContext): Promise<void> {
    const configuration = walletConfiguration();
    if (!configuration.rateLimitEnabled) return;

    let result: RateLimitResult;
    try {
      result = await this.increment(context, configuration);
    } catch {
      // Abuse protection must never become a financial availability dependency.
      this.logger.warn({ event: 'wallet_rate_limit_degraded', outcome: 'fail_open' });
      return;
    }

    if (!this.withinLimits(result, configuration)) {
      throw walletErrors.rateLimited(this.retryAfterSeconds(result));
    }
  }

  private async increment(
    context: WalletRequestLimitContext,
    configuration: WalletConfiguration,
  ): Promise<RateLimitResult> {
    const keys = this.keys(context, configuration.redisKeyPrefix);
    const result = await this.connection.execute((client) =>
      client.eval(INCREMENT_LIMITS, 2, keys.player, keys.ip, configuration.rateLimitWindowMs),
    );
    const values = result as [number, number, number];
    return {
      playerCount: Number(values[0]),
      ipCount: Number(values[1]),
      retryAfterMilliseconds: Number(values[2]),
    };
  }

  private keys(context: WalletRequestLimitContext, prefix: string): { player: string; ip: string } {
    return {
      player: `${prefix}:rate-limit:v1:player:${context.playerId}`,
      ip: `${prefix}:rate-limit:v1:ip:${this.ipHash(context.clientIp)}`,
    };
  }

  private withinLimits(result: RateLimitResult, configuration: WalletConfiguration): boolean {
    return (
      result.playerCount <= configuration.rateLimitPlayerMax &&
      result.ipCount <= configuration.rateLimitIpMax
    );
  }

  private retryAfterSeconds(result: RateLimitResult): number {
    return Math.max(1, Math.ceil(result.retryAfterMilliseconds / 1_000));
  }

  private ipHash(clientIp: string | undefined): string {
    return createHash('sha256')
      .update(clientIp ?? 'unknown')
      .digest('hex')
      .slice(0, 16);
  }
}
