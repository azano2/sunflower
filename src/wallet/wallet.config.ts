/**
 * Every tunable the wallet service reads, in one place, with its default. Values are read at call
 * time — never cached at module load — so a test can override one variable for one case.
 */
export interface WalletConfiguration {
  transactionMaxWaitMs: number;
  transactionTimeoutMs: number;
  lockTimeoutMs: number;
  rateLimitEnabled: boolean;
  rateLimitPlayerMax: number;
  rateLimitIpMax: number;
  rateLimitWindowMs: number;
  balanceCacheTtlMs: number;
  redisUrl: string;
  redisKeyPrefix: string;
}

export function walletConfiguration(): WalletConfiguration {
  return {
    transactionMaxWaitMs: positiveInteger('WALLET_TRANSACTION_MAX_WAIT_MS', 2_000),
    transactionTimeoutMs: positiveInteger('WALLET_TRANSACTION_TIMEOUT_MS', 5_000),
    lockTimeoutMs: positiveInteger('WALLET_LOCK_TIMEOUT_MS', 2_000),
    rateLimitEnabled: process.env.WALLET_RATE_LIMIT_ENABLED !== 'false',
    rateLimitPlayerMax: positiveInteger('WALLET_RATE_LIMIT_PLAYER_MAX', 100),
    rateLimitIpMax: positiveInteger('WALLET_RATE_LIMIT_IP_MAX', 10_000),
    rateLimitWindowMs: positiveInteger('WALLET_RATE_LIMIT_WINDOW_MS', 60_000),
    balanceCacheTtlMs: positiveInteger('WALLET_BALANCE_CACHE_TTL_MS', 5_000),
    redisUrl: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    redisKeyPrefix: process.env.WALLET_REDIS_KEY_PREFIX ?? 'wallet',
  };
}

function positiveInteger(name: string, fallback: number): number {
  const configured = Number(process.env[name]);
  return Number.isInteger(configured) && configured > 0 ? configured : fallback;
}
