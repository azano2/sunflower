import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertWalletReconciled,
  cleanupWalletFixture,
  createWalletFixture,
  expectWalletDurableState,
  WalletFixture,
} from './helpers/test-db';
import { createTestApplication, expectErrorResponse } from './helpers/test-app';

const apiKey = 'test-api-key';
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

async function fixture(): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma);
  fixtures.push(created);
  return created;
}

function postCommand(path: string, idempotencyKey: string) {
  return request(app.getHttpServer())
    .post(path)
    .set('X-API-Key', apiKey)
    .set('X-Idempotency-Key', idempotencyKey);
}

async function createBet(wallet: WalletFixture): Promise<string> {
  const response = await postCommand(
    `/players/${wallet.playerId}/wallet/bet`,
    `setup-bet-${wallet.playerId}`,
  ).send({ amount: 10, currency: wallet.currency, gameId: 'setup-game' });
  expect(response.status).toBe(200);
  return response.body.transaction.id;
}

describe('wallet command contracts', () => {
  it('deposits 100.00 and returns one completed transaction with balance 1100.00', async () => {
    const wallet = await fixture();
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/deposit`,
      `deposit-${wallet.playerId}`,
    ).send({ amount: 100, currency: wallet.currency });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      transaction: {
        id: expect.any(String),
        type: 'DEPOSIT',
        amount: '100.00',
        status: 'COMPLETED',
      },
      balance: '1100.00',
    });
  });

  it('withdraws 50.00 and returns one completed transaction with balance 950.00', async () => {
    const wallet = await fixture();
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/withdraw`,
      `withdraw-${wallet.playerId}`,
    ).send({ amount: 50, currency: wallet.currency });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      transaction: {
        id: expect.any(String),
        type: 'WITHDRAWAL',
        amount: '50.00',
        status: 'COMPLETED',
      },
      balance: '950.00',
    });
  });

  it('matches the published insufficient-withdrawal error exactly', async () => {
    const wallet = await fixture();
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/withdraw`,
      `insufficient-withdrawal-${wallet.playerId}`,
    ).send({ amount: 1000.01, currency: wallet.currency });

    expectErrorResponse(response, {
      status: 400,
      error: 'INSUFFICIENT_BALANCE',
      message: 'Wallet balance is insufficient for this withdrawal',
    });
  });

  it('places a 10.00 bet and returns one completed transaction with balance 990.00', async () => {
    const wallet = await fixture();
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/bet`,
      `bet-${wallet.playerId}`,
    ).send({ amount: 10, currency: wallet.currency, gameId: 'roulette-123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      transaction: {
        id: expect.any(String),
        type: 'BET',
        amount: '10.00',
        status: 'COMPLETED',
      },
      balance: '990.00',
    });
  });

  it.each(['deposit', 'withdraw', 'bet', 'win'])(
    'rejects an unsafe %s amount before creating any durable effect',
    async (operation) => {
      const wallet = await fixture();
      const key = `unsafe-${operation}-${wallet.playerId}`;
      const response = await postCommand(
        `/players/${wallet.playerId}/wallet/${operation}`,
        key,
      ).send({
        amount: 1_000_000_000.01,
        currency: wallet.currency,
        ...(operation === 'bet' ? { gameId: 'game' } : {}),
        ...(operation === 'win' ? { betTransactionId: 'bet' } : {}),
      });

      expectErrorResponse(response, {
        status: 400,
        error: 'VALIDATION_ERROR',
        message:
          'amount must be positive, finite, no greater than 1000000000.00, and have at most two decimal places',
      });
      await expectWalletDurableState(
        prisma,
        wallet,
        { balance: wallet.openingBalance, transactionCount: 0, idempotencyCount: 0 },
        key,
      );
    },
  );
});

describe('win settlement contracts', () => {
  it('credits a valid bet once and returns its reference', async () => {
    const wallet = await fixture();
    const betTransactionId = await createBet(wallet);
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/win`,
      `win-${wallet.playerId}`,
    ).send({ amount: 25, currency: wallet.currency, betTransactionId });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      transaction: {
        id: expect.any(String),
        type: 'WIN',
        amount: '25.00',
        status: 'COMPLETED',
        referenceId: betTransactionId,
      },
      balance: '1015.00',
    });
  });

  it('returns BET_NOT_FOUND for an unknown reference', async () => {
    const wallet = await fixture();
    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/win`,
      `missing-win-${wallet.playerId}`,
    ).send({ amount: 25, currency: wallet.currency, betTransactionId: 'unknown-bet' });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'BET_NOT_FOUND',
      message: 'The referenced bet was not found',
    });
  });

  it('returns BET_ALREADY_SETTLED when a different key settles the bet again', async () => {
    const wallet = await fixture();
    const betTransactionId = await createBet(wallet);
    const body = { amount: 25, currency: wallet.currency, betTransactionId };
    await postCommand(`/players/${wallet.playerId}/wallet/win`, `first-win-${wallet.playerId}`).send(body);

    const response = await postCommand(
      `/players/${wallet.playerId}/wallet/win`,
      `second-win-${wallet.playerId}`,
    ).send(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'BET_ALREADY_SETTLED',
      message: 'The referenced bet is already settled',
    });
  });
});

describe('shared wallet route contracts', () => {
  it.each([
    ['post', '/players/player-id/wallet/deposit', { amount: 1, currency: 'SC' }],
    ['post', '/players/player-id/wallet/withdraw', { amount: 1, currency: 'SC' }],
    ['post', '/players/player-id/wallet/bet', { amount: 1, currency: 'SC', gameId: 'game' }],
    [
      'post',
      '/players/player-id/wallet/win',
      { amount: 1, currency: 'SC', betTransactionId: 'bet' },
    ],
    ['get', '/players/player-id/wallet/transactions?currency=SC', undefined],
  ] as const)('requires the API key for %s %s', async (method, path, body) => {
    const pending = request(app.getHttpServer())[method](path);
    if (body) pending.send(body);
    const response = await pending;

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'UNAUTHORIZED',
      message: 'Invalid or missing API key',
    });
  });

  it.each([
    ['deposit', { amount: 1, currency: 'SC' }],
    ['withdraw', { amount: 1, currency: 'SC' }],
    ['bet', { amount: 1, currency: 'SC', gameId: 'game' }],
    ['win', { amount: 1, currency: 'SC', betTransactionId: 'bet' }],
  ])('requires a non-empty idempotency key for %s', async (operation, body) => {
    const wallet = await fixture();
    const response = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/${operation}`)
      .set('X-API-Key', apiKey)
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'X-Idempotency-Key header is required',
    });
  });

  it.each(['   ', 'x'.repeat(256)])('rejects invalid idempotency key %p before command processing', async (key) => {
    const wallet = await fixture();
    const response = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/deposit`)
      .set('X-API-Key', apiKey)
      .set('X-Idempotency-Key', key)
      .send({ amount: 1, currency: wallet.currency });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(
      key.trim().length === 0 ? 'IDEMPOTENCY_KEY_REQUIRED' : 'VALIDATION_ERROR',
    );
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(0);
  });

  it('returns the authoritative balance when Redis is unavailable', async () => {
    const previousUrl = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const outageApp = await createTestApplication();
    if (previousUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousUrl;
    const wallet = await fixture();

    try {
      const response = await request(outageApp.getHttpServer())
        .get(`/players/${wallet.playerId}/wallet/balance`)
        .query({ currency: wallet.currency })
        .set('X-API-Key', apiKey);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        currency: wallet.currency,
        balance: wallet.openingBalance,
      });
    } finally {
      await outageApp.close();
    }
  });
});
