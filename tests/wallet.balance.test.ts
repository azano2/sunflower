import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertWalletReconciled,
  cleanupWalletFixture,
  createWalletFixture,
  WalletFixture,
} from './helpers/test-db';
import { createTestApplication } from './helpers/test-app';

let app: INestApplication;
let prisma: PrismaService;
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  app = await createTestApplication();
  prisma = app.get(PrismaService);
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await assertWalletReconciled(prisma, fixture);
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
});

afterAll(async () => {
  await app.close();
});

async function fixture(balance = '100.00'): Promise<WalletFixture> {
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

function command(wallet: WalletFixture, operation: string, body: object, key: string) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/${operation}`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', key)
    .send(body);
}

describe('authoritative wallet balance', () => {
  it('returns the stored balance as fixed-scale money', async () => {
    const wallet = await fixture('123.45');

    const response = await readBalance(wallet);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ currency: wallet.currency, balance: '123.45' });
  });

  // The endpoint reads the wallet row inside the request, so it cannot serve a value from before a
  // command that has already returned. This is the whole reason no balance cache sits in front of it.
  it('observes every committed command type, including rollback', async () => {
    const wallet = await fixture('100.00');
    const suffix = randomUUID();
    expect((await readBalance(wallet)).body.balance).toBe('100.00');

    await command(wallet, 'deposit', { amount: 10, currency: wallet.currency }, `d-${suffix}`);
    expect((await readBalance(wallet)).body.balance).toBe('110.00');

    await command(wallet, 'withdraw', { amount: 5, currency: wallet.currency }, `w-${suffix}`);
    expect((await readBalance(wallet)).body.balance).toBe('105.00');

    const bet = await command(
      wallet,
      'bet',
      { amount: 5, currency: wallet.currency, gameId: 'balance-game' },
      `b-${suffix}`,
    );
    expect((await readBalance(wallet)).body.balance).toBe('100.00');

    const win = await command(
      wallet,
      'win',
      { amount: 10, currency: wallet.currency, betTransactionId: bet.body.transaction.id },
      `win-${suffix}`,
    );
    expect((await readBalance(wallet)).body.balance).toBe('110.00');

    await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/rollback/${win.body.transaction.id}`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `r-${suffix}`)
      .expect(200);
    expect((await readBalance(wallet)).body.balance).toBe('100.00');
  });

  it('agrees with the balance the command itself returned', async () => {
    const wallet = await fixture('100.00');
    const deposit = await command(
      wallet,
      'deposit',
      { amount: 0.01, currency: wallet.currency },
      `agree-${randomUUID()}`,
    );

    expect((await readBalance(wallet)).body.balance).toBe(deposit.body.balance);
  });

  it('serves reads while Redis is unavailable', async () => {
    const previousUrl = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const outageApp = await createTestApplication();
    if (previousUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousUrl;
    const wallet = await fixture('88.00');

    try {
      const response = await request(outageApp.getHttpServer())
        .get(`/players/${wallet.playerId}/wallet/balance`)
        .query({ currency: wallet.currency })
        .set('X-API-Key', 'test-api-key');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ currency: wallet.currency, balance: '88.00' });
    } finally {
      await outageApp.close();
    }
  });

  it('distinguishes a missing player from a missing currency wallet', async () => {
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

  it('rejects a missing currency with the validation envelope', async () => {
    const wallet = await fixture();

    const response = await request(app.getHttpServer())
      .get(`/players/${wallet.playerId}/wallet/balance`)
      .set('X-API-Key', 'test-api-key');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('VALIDATION_ERROR');
  });
});
