import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { cleanupWalletFixture, createWalletFixture, WalletFixture } from './helpers/test-db';
import { createTestApplication } from './helpers/test-app';

let app: INestApplication;
let prisma: PrismaService;
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  app = await createTestApplication();
  prisma = app.get(PrismaService);
});

// No reconciliation assertion here: these tests poke the wallet row directly, bypassing the
// ledger, to make a cache hit observable from the outside.
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
});

afterAll(async () => {
  await app.close();
});

async function fixture(balance: string): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma, { balance });
  fixtures.push(created);
  return created;
}

function readBalance(wallet: WalletFixture) {
  return request(app.getHttpServer())
    .get(`/players/${wallet.playerId}/wallet/balance`)
    .query({ currency: wallet.currency })
    .set('X-API-Key', 'test-api-key');
}

function setStoredBalance(wallet: WalletFixture, balance: string) {
  return prisma.wallet.update({
    where: { id: wallet.walletId },
    data: { balance: new Prisma.Decimal(balance) },
  });
}

describe('Redis balance cache', () => {
  it('serves the cached value after the first read', async () => {
    const wallet = await fixture('100.00');
    expect((await readBalance(wallet)).body.balance).toBe('100.00');

    // Change the row without going through a command, so no invalidation happens. A second read
    // that still reports the old value can only have come from the cache.
    await setStoredBalance(wallet, '555.00');

    expect((await readBalance(wallet)).body.balance).toBe('100.00');
  });

  it('drops the cached value once its TTL elapses', async () => {
    process.env.WALLET_BALANCE_CACHE_TTL_MS = '100';
    try {
      const wallet = await fixture('100.00');
      expect((await readBalance(wallet)).body.balance).toBe('100.00');
      await setStoredBalance(wallet, '555.00');

      await new Promise((resolve) => setTimeout(resolve, 200));

      expect((await readBalance(wallet)).body.balance).toBe('555.00');
    } finally {
      delete process.env.WALLET_BALANCE_CACHE_TTL_MS;
    }
  });

  it('invalidates on every committed command so reads observe the new balance', async () => {
    const wallet = await fixture('100.00');
    expect((await readBalance(wallet)).body.balance).toBe('100.00');

    const deposit = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/deposit`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `cache-deposit-${wallet.playerId}`)
      .send({ amount: 25, currency: wallet.currency });
    expect(deposit.status).toBe(200);

    expect((await readBalance(wallet)).body.balance).toBe('125.00');
  });

  it('invalidates on rollback', async () => {
    const wallet = await fixture('100.00');
    const deposit = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/deposit`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `cache-rollback-deposit-${wallet.playerId}`)
      .send({ amount: 25, currency: wallet.currency });
    expect(deposit.status).toBe(200);
    expect((await readBalance(wallet)).body.balance).toBe('125.00');

    const rollback = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/rollback/${deposit.body.transaction.id}`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `cache-rollback-${randomUUID()}`);
    expect(rollback.status).toBe(200);

    expect((await readBalance(wallet)).body.balance).toBe('100.00');
  });
});
