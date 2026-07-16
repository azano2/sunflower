import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import Redis from 'ioredis';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertWalletReconciled,
  cleanupWalletFixture,
  createWalletFixture,
  WalletFixture,
} from './helpers/test-db';
import { createTestApplication } from './helpers/test-app';

const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const redisPrefix = `wallet-rate-test:${randomUUID()}`;
const originalEnvironment = {
  enabled: process.env.WALLET_RATE_LIMIT_ENABLED,
  playerMax: process.env.WALLET_RATE_LIMIT_PLAYER_MAX,
  ipMax: process.env.WALLET_RATE_LIMIT_IP_MAX,
  windowMs: process.env.WALLET_RATE_LIMIT_WINDOW_MS,
  prefix: process.env.WALLET_REDIS_KEY_PREFIX,
};

let app: INestApplication;
let prisma: PrismaService;
let redis: Redis;
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  process.env.WALLET_RATE_LIMIT_ENABLED = 'true';
  process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '2';
  process.env.WALLET_RATE_LIMIT_IP_MAX = '100';
  process.env.WALLET_RATE_LIMIT_WINDOW_MS = '1000';
  process.env.WALLET_REDIS_KEY_PREFIX = redisPrefix;
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, retryStrategy: () => null });
  app = await createTestApplication();
  prisma = app.get(PrismaService);
});

afterEach(async () => {
  await clearRateLimitKeys();
  process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '2';
  process.env.WALLET_RATE_LIMIT_IP_MAX = '100';
  process.env.WALLET_RATE_LIMIT_WINDOW_MS = '1000';
  for (const fixture of fixtures.splice(0)) {
    await assertWalletReconciled(prisma, fixture);
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
});

afterAll(async () => {
  await app.close();
  const redisEnded = new Promise<void>((resolve) => redis.once('end', resolve));
  await redis.quit();
  await redisEnded;
  restoreEnvironment();
});

async function fixture(): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma, { balance: '100.00' });
  fixtures.push(created);
  return created;
}

function deposit(wallet: WalletFixture, key: string, amount = 1, targetApp = app) {
  return request(targetApp.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/deposit`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', key)
    .send({ amount, currency: wallet.currency });
}

async function clearRateLimitKeys(): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(
      cursor,
      'MATCH',
      `${redisPrefix}:rate-limit:*`,
      'COUNT',
      100,
    );
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');
}

function restoreEnvironment(): void {
  for (const [name, value] of Object.entries({
    WALLET_RATE_LIMIT_ENABLED: originalEnvironment.enabled,
    WALLET_RATE_LIMIT_PLAYER_MAX: originalEnvironment.playerMax,
    WALLET_RATE_LIMIT_IP_MAX: originalEnvironment.ipMax,
    WALLET_RATE_LIMIT_WINDOW_MS: originalEnvironment.windowMs,
    WALLET_REDIS_KEY_PREFIX: originalEnvironment.prefix,
  })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

describe('Redis wallet rate limiting', () => {
  it('allows requests through the player threshold and rejects the next operation', async () => {
    const wallet = await fixture();

    expect((await deposit(wallet, `one-${wallet.playerId}`)).status).toBe(200);
    expect((await deposit(wallet, `two-${wallet.playerId}`)).status).toBe(200);
    const limited = await deposit(wallet, `three-${wallet.playerId}`);

    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('1');
    expect(limited.headers['retry-after']).toMatch(/^\d+$/);
    expect(limited.body).toEqual({
      error: 'RATE_LIMITED',
      message: 'Wallet request rate limit exceeded',
    });
    expect(Object.keys(limited.body).sort()).toEqual(['error', 'message']);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(2);
  });

  it('tracks player limits independently', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '1';
    const first = await fixture();
    const second = await fixture();

    expect((await deposit(first, `first-${first.playerId}`)).status).toBe(200);
    expect((await deposit(first, `limited-${first.playerId}`)).status).toBe(429);
    expect((await deposit(second, `first-${second.playerId}`)).status).toBe(200);
  });

  it('enforces an IP threshold across independent players', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '100';
    process.env.WALLET_RATE_LIMIT_IP_MAX = '2';
    const wallets = await Promise.all([fixture(), fixture(), fixture()]);

    expect((await deposit(wallets[0], `ip-one-${wallets[0].playerId}`)).status).toBe(200);
    expect((await deposit(wallets[1], `ip-two-${wallets[1].playerId}`)).status).toBe(200);
    expect((await deposit(wallets[2], `ip-three-${wallets[2].playerId}`)).status).toBe(429);
  });

  it('opens a fresh quota after the fixed window expires', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '1';
    process.env.WALLET_RATE_LIMIT_WINDOW_MS = '100';
    const wallet = await fixture();

    expect((await deposit(wallet, `window-one-${wallet.playerId}`)).status).toBe(200);
    expect((await deposit(wallet, `window-limited-${wallet.playerId}`)).status).toBe(429);
    await new Promise<void>((resolve) => setTimeout(resolve, 150));

    expect((await deposit(wallet, `window-two-${wallet.playerId}`)).status).toBe(200);
  });

  it('meters a replay like any other request and sheds it once quota is exhausted', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '1';
    const wallet = await fixture();
    const key = `replay-${wallet.playerId}`;
    expect((await deposit(wallet, key)).status).toBe(200);

    // A replay is real work arriving over the wire, so it consumes quota and is shed in front of
    // PostgreSQL. Quota is abuse protection, not a statement about idempotency.
    const replay = await deposit(wallet, key);

    expect(replay.status).toBe(429);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
  });

  it('replays the original response while quota remains', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '5';
    const wallet = await fixture();
    const key = `replay-within-quota-${wallet.playerId}`;
    const first = await deposit(wallet, key);

    const replay = await deposit(wallet, key);

    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
  });

  it('returns an idempotency conflict while quota remains', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '5';
    const wallet = await fixture();
    const key = `conflict-${wallet.playerId}`;
    await deposit(wallet, key, 1);

    const response = await deposit(wallet, key, 2);

    expect(response.status).toBe(409);
    expect(response.body.error).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });

  it('does not meter reads', async () => {
    process.env.WALLET_RATE_LIMIT_PLAYER_MAX = '1';
    const wallet = await fixture();
    expect((await deposit(wallet, `read-scope-${wallet.playerId}`)).status).toBe(200);

    const history = await request(app.getHttpServer())
      .get(`/players/${wallet.playerId}/wallet/transactions`)
      .query({ currency: wallet.currency })
      .set('X-API-Key', 'test-api-key');

    expect(history.status).toBe(200);
  });

  it('fails open when Redis is unavailable', async () => {
    const previousUrl = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const outageApp = await createTestApplication();
    if (previousUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousUrl;
    const wallet = await fixture();

    try {
      const response = await deposit(wallet, `outage-${wallet.playerId}`, 1, outageApp);
      expect(response.status).toBe(200);
    } finally {
      await outageApp.close();
    }
  });
});
