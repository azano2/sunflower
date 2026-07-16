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
const redisPrefix = `wallet-cache-test:${randomUUID()}`;
const originalEnvironment = {
  prefix: process.env.WALLET_REDIS_KEY_PREFIX,
};

let app: INestApplication;
let prisma: PrismaService;
let redis: Redis;
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  process.env.WALLET_REDIS_KEY_PREFIX = redisPrefix;
  redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, retryStrategy: () => null });
  app = await createTestApplication();
  prisma = app.get(PrismaService);
});

afterEach(async () => {
  await clearCacheKeys();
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

async function fixture(balance = '100.00'): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma, { balance });
  fixtures.push(created);
  return created;
}

function balance(wallet: WalletFixture, targetApp = app) {
  return request(targetApp.getHttpServer())
    .get(`/players/${wallet.playerId}/wallet/balance`)
    .query({ currency: wallet.currency })
    .set('X-API-Key', 'test-api-key');
}

function postCommand(
  wallet: WalletFixture,
  operation: string,
  body: object,
  idempotencyKey: string,
) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/${operation}`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', idempotencyKey)
    .send(body);
}

function rollback(wallet: WalletFixture, transactionId: string, idempotencyKey: string) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/rollback/${transactionId}`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', idempotencyKey);
}

function cacheKey(wallet: WalletFixture): string {
  return `${redisPrefix}:balance:v1:${wallet.playerId}:${wallet.currency}`;
}

async function clearCacheKeys(): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(
      cursor,
      'MATCH',
      `${redisPrefix}:balance:*`,
      'COUNT',
      100,
    );
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');
}

function restoreEnvironment(): void {
  if (originalEnvironment.prefix === undefined) delete process.env.WALLET_REDIS_KEY_PREFIX;
  else process.env.WALLET_REDIS_KEY_PREFIX = originalEnvironment.prefix;
}

describe('authoritative wallet balance', () => {
  it('reads PostgreSQL without populating Redis', async () => {
    const wallet = await fixture('123.45');

    const response = await balance(wallet);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ currency: wallet.currency, balance: '123.45' });
    expect(await redis.get(cacheKey(wallet))).toBeNull();
  });

  it('ignores an older Redis balance on 100 post-commit reads', async () => {
    const wallet = await fixture('100.00');
    await redis.set(cacheKey(wallet), '77.25', 'EX', 30);

    const responses = [];
    for (let attempt = 0; attempt < 100; attempt += 1) {
      responses.push(await balance(wallet));
    }

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(
      responses.every(
        (response) =>
          response.body.currency === wallet.currency && response.body.balance === '100.00',
      ),
    ).toBe(true);
  });

  it('ignores malformed legacy cache data', async () => {
    const wallet = await fixture('100.00');
    await redis.set(cacheKey(wallet), 'not-money', 'EX', 30);

    const response = await balance(wallet);

    expect(response.status).toBe(200);
    expect(response.body.balance).toBe('100.00');
    expect(await redis.get(cacheKey(wallet))).toBe('not-money');
  });

  it('observes every committed command type, including rollback', async () => {
    const wallet = await fixture('100.00');
    expect((await balance(wallet)).body.balance).toBe('100.00');

    await postCommand(
      wallet,
      'deposit',
      { amount: 10, currency: wallet.currency },
      `cache-deposit-${wallet.playerId}`,
    );
    expect((await balance(wallet)).body.balance).toBe('110.00');

    await postCommand(
      wallet,
      'withdraw',
      { amount: 5, currency: wallet.currency },
      `cache-withdraw-${wallet.playerId}`,
    );
    expect((await balance(wallet)).body.balance).toBe('105.00');

    const bet = await postCommand(
      wallet,
      'bet',
      { amount: 5, currency: wallet.currency, gameId: 'cache-game' },
      `cache-bet-${wallet.playerId}`,
    );
    expect((await balance(wallet)).body.balance).toBe('100.00');

    const win = await postCommand(
      wallet,
      'win',
      { amount: 10, currency: wallet.currency, betTransactionId: bet.body.transaction.id },
      `cache-win-${wallet.playerId}`,
    );
    expect((await balance(wallet)).body.balance).toBe('110.00');

    await rollback(wallet, win.body.transaction.id, `cache-rollback-${wallet.playerId}`);
    expect((await balance(wallet)).body.balance).toBe('100.00');
  });

  it('falls back to PostgreSQL when Redis is unavailable', async () => {
    const previousUrl = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const outageApp = await createTestApplication();
    if (previousUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousUrl;
    const wallet = await fixture('88.00');

    try {
      const response = await balance(wallet, outageApp);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ currency: wallet.currency, balance: '88.00' });
    } finally {
      await outageApp.close();
    }
  });

  it('preserves player and wallet not-found contracts', async () => {
    const missingPlayer = await request(app.getHttpServer())
      .get('/players/missing-player/wallet/balance')
      .query({ currency: 'SC' })
      .set('X-API-Key', 'test-api-key');
    expect(missingPlayer.status).toBe(404);
    expect(missingPlayer.body.error).toBe('PLAYER_NOT_FOUND');

    const wallet = await fixture();
    const missingWallet = await request(app.getHttpServer())
      .get(`/players/${wallet.playerId}/wallet/balance`)
      .query({ currency: 'GC' })
      .set('X-API-Key', 'test-api-key');
    expect(missingWallet.status).toBe(404);
    expect(missingWallet.body.error).toBe('WALLET_NOT_FOUND');
  });
});
