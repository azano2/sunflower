import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { WalletDomainError, walletErrors } from '../../wallet.errors';
import {
  WalletRequestLimitContext,
  WalletRequestLimiter,
} from '../../ports/wallet-request-limiter';
import { RedisConnection } from './redis-connection';
import { positiveIntegerFromEnvironment } from '../../../common/configuration/positive-integer-configuration';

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
  private readonly prefix = process.env.WALLET_REDIS_KEY_PREFIX ?? 'wallet';

  constructor(private readonly connection: RedisConnection) {
    super();
  }

  async assertAllowed(context: WalletRequestLimitContext): Promise<void> {
    if (!this.enabled()) return;

    try {
      const result = await this.increment(context);
      if (this.withinLimits(result)) return;
      throw walletErrors.rateLimited(this.retryAfterSeconds(result));
    } catch (error) {
      if (this.isRateLimitError(error)) throw error;
      this.logger.warn({ event: 'wallet_rate_limit_degraded', outcome: 'fail_open' });
    }
  }

  private async increment(context: WalletRequestLimitContext): Promise<RateLimitResult> {
    const keys = this.keys(context);
    const result = await this.connection.execute((client) =>
      client.eval(INCREMENT_LIMITS, 2, keys.player, keys.ip, this.windowMilliseconds()),
    );
    const values = result as [number, number, number];
    return {
      playerCount: Number(values[0]),
      ipCount: Number(values[1]),
      retryAfterMilliseconds: Number(values[2]),
    };
  }

  private keys(context: WalletRequestLimitContext): { player: string; ip: string } {
    return {
      player: `${this.prefix}:rate-limit:v1:player:${context.playerId}`,
      ip: `${this.prefix}:rate-limit:v1:ip:${this.ipHash(context.clientIp)}`,
    };
  }

  private withinLimits(result: RateLimitResult): boolean {
    return result.playerCount <= this.playerMaximum() && result.ipCount <= this.ipMaximum();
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

  private enabled(): boolean {
    return process.env.WALLET_RATE_LIMIT_ENABLED !== 'false';
  }

  private playerMaximum(): number {
    return positiveIntegerFromEnvironment('WALLET_RATE_LIMIT_PLAYER_MAX', 100);
  }

  private ipMaximum(): number {
    return positiveIntegerFromEnvironment('WALLET_RATE_LIMIT_IP_MAX', 10_000);
  }

  private windowMilliseconds(): number {
    return positiveIntegerFromEnvironment('WALLET_RATE_LIMIT_WINDOW_MS', 60_000);
  }

  private isRateLimitError(error: unknown): boolean {
    return error instanceof WalletDomainError && error.details.code === 'RATE_LIMITED';
  }
}
