import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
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

async function seedTransactions(walletId: string, count: number) {
  const transactions = [];
  for (let index = 0; index < count; index += 1) {
    transactions.push(
      await prisma.transaction.create({
        data: {
          walletId,
          type: 'DEPOSIT',
          amount: new Prisma.Decimal(`${index + 1}.00`),
        },
      }),
    );
  }
  return transactions;
}

function history(playerId: string, query: Record<string, string | number> = {}) {
  return request(app.getHttpServer())
    .get(`/players/${playerId}/wallet/transactions`)
    .set('X-API-Key', 'test-api-key')
    .query(query);
}

describe('transaction history', () => {
  it('uses page 1 and limit 20 defaults with accurate totals', async () => {
    const wallet = await fixture();
    await seedTransactions(wallet.walletId, 25);

    const response = await history(wallet.playerId, { currency: wallet.currency });

    expect(response.status).toBe(200);
    expect(response.body.transactions).toHaveLength(20);
    expect(response.body.pagination).toEqual({ page: 1, limit: 20, total: 25, totalPages: 2 });
  });

  it('orders tied timestamps by transaction id descending without page overlap', async () => {
    const wallet = await fixture();
    const transactions = await seedTransactions(wallet.walletId, 3);
    const tiedAt = new Date('2026-01-15T12:00:00.000Z');
    await prisma.transaction.updateMany({
      where: { id: { in: transactions.map(({ id }) => id) } },
      data: { createdAt: tiedAt },
    });
    const expectedOrder = transactions.map(({ id }) => id).sort().reverse();

    const firstPage = await history(wallet.playerId, {
      currency: wallet.currency,
      page: 1,
      limit: 2,
    });
    const secondPage = await history(wallet.playerId, {
      currency: wallet.currency,
      page: 2,
      limit: 2,
    });

    expect(firstPage.body.transactions.map(({ id }: { id: string }) => id)).toEqual(
      expectedOrder.slice(0, 2),
    );
    expect(secondPage.body.transactions.map(({ id }: { id: string }) => id)).toEqual(
      expectedOrder.slice(2),
    );
  });

  it('isolates history by the requested currency wallet', async () => {
    const wallet = await fixture();
    const gcWallet = await prisma.wallet.create({
      data: { playerId: wallet.playerId, currency: 'GC', balance: '0.00' },
    });
    await seedTransactions(wallet.walletId, 2);
    await seedTransactions(gcWallet.id, 3);

    const response = await history(wallet.playerId, { currency: wallet.currency });

    expect(response.status).toBe(200);
    expect(response.body.transactions).toHaveLength(2);
    expect(response.body.pagination.total).toBe(2);
  });

  it('returns an empty out-of-range page with retained totals', async () => {
    const wallet = await fixture();
    await seedTransactions(wallet.walletId, 2);

    const response = await history(wallet.playerId, {
      currency: wallet.currency,
      page: 4,
      limit: 1,
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      transactions: [],
      pagination: { page: 4, limit: 1, total: 2, totalPages: 2 },
    });
  });

  it('returns totalPages zero when the wallet has no transactions', async () => {
    const wallet = await fixture();

    const response = await history(wallet.playerId, { currency: wallet.currency });

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it.each([
    { currency: 'SC', page: 0 },
    { currency: 'SC', limit: 0 },
    { currency: 'SC', limit: 101 },
    {},
  ])('rejects invalid query %p with VALIDATION_ERROR', async (query) => {
    const wallet = await fixture();
    const response = await history(wallet.playerId, query as Record<string, string | number>);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('VALIDATION_ERROR');
    expect(response.body.message).toEqual(expect.any(String));
  });

  it('distinguishes missing player from a missing currency wallet', async () => {
    const wallet = await fixture();
    const missingPlayer = await history('unknown-player', { currency: 'SC' });
    const missingWallet = await history(wallet.playerId, { currency: 'GC' });

    expect(missingPlayer.status).toBe(404);
    expect(missingPlayer.body.error).toBe('PLAYER_NOT_FOUND');
    expect(missingWallet.status).toBe(404);
    expect(missingWallet.body.error).toBe('WALLET_NOT_FOUND');
  });
});
