import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertWalletReconciled,
  cleanupWalletFixture,
  createWalletFixture,
  walletReconciliation,
  WalletFixture,
} from './helpers/test-db';
import {
  ConcurrencyBarrier,
  ConcurrencyBarrierInterceptor,
} from './helpers/concurrency-barrier.interceptor';
import { createTestApplication } from './helpers/test-app';

const probe = new PrismaService();
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  await probe.$connect();
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await assertWalletReconciled(probe, fixture);
    await cleanupWalletFixture(probe, fixture.playerId);
  }
});

afterAll(async () => {
  await probe.$disconnect();
});

async function fixture(balance: string): Promise<WalletFixture> {
  const created = await createWalletFixture(probe, { balance });
  fixtures.push(created);
  return created;
}

async function concurrentApplications(expectedRequests: number): Promise<INestApplication[]> {
  const barrier = new ConcurrencyBarrier(expectedRequests);
  return Promise.all([
    createTestApplication({ interceptors: [new ConcurrencyBarrierInterceptor(barrier)] }),
    createTestApplication({ interceptors: [new ConcurrencyBarrierInterceptor(barrier)] }),
  ]);
}

function debit(app: INestApplication, wallet: WalletFixture, amount: number, key: string) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/withdraw`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', key)
    .send({ amount, currency: wallet.currency });
}

describe('two-instance wallet concurrency', () => {
  it('allows exactly one of two 100.00 debits against 150.00', async () => {
    const wallet = await fixture('150.00');
    const apps = await concurrentApplications(2);
    try {
      const responses = await Promise.all([
        debit(apps[0], wallet, 100, `two-a-${wallet.playerId}`),
        debit(apps[1], wallet, 100, `two-b-${wallet.playerId}`),
      ]);

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
      expect(await probe.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
      expect(await walletReconciliation(probe, wallet)).toEqual({
        storedBalance: '50.00',
        ledgerBalance: '50.00',
      });
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  it('allows exactly ten of twenty debits on ten isolated two-instance repetitions', async () => {
    for (let repetition = 0; repetition < 10; repetition += 1) {
      const wallet = await fixture('100.00');
      const apps = await concurrentApplications(20);
      try {
        const settled = await Promise.allSettled(
          Array.from({ length: 20 }, (_, index) =>
            debit(
              apps[index % 2],
              wallet,
              10,
              `boundary-${repetition}-${index}-${wallet.playerId}`,
            ),
          ),
        );
        const rejected = settled.filter((result) => result.status === 'rejected');
        const responses = settled
          .filter((result) => result.status === 'fulfilled')
          .map((result) => result.value);

        expect(rejected).toEqual([]);
        expect(responses.every(({ status }) => [200, 400].includes(status))).toBe(true);
        expect(responses.filter(({ status }) => status === 200)).toHaveLength(10);
        expect(responses.filter(({ status }) => status === 400)).toHaveLength(10);
        expect(await probe.transaction.count({ where: { walletId: wallet.walletId } })).toBe(10);
        expect(await walletReconciliation(probe, wallet)).toEqual({
          storedBalance: '0.00',
          ledgerBalance: '0.00',
        });
      } finally {
        await Promise.all(apps.map((app) => app.close()));
      }
    }
  });

  it('preserves every concurrent credit', async () => {
    const wallet = await fixture('0.00');
    const apps = await concurrentApplications(20);
    try {
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          request(apps[index % 2].getHttpServer())
            .post(`/players/${wallet.playerId}/wallet/deposit`)
            .set('X-API-Key', 'test-api-key')
            .set('X-Idempotency-Key', `credit-${index}-${wallet.playerId}`)
            .send({ amount: 1, currency: wallet.currency }),
        ),
      );

      expect(responses.every(({ status }) => status === 200)).toBe(true);
      expect(await walletReconciliation(probe, wallet)).toEqual({
        storedBalance: '20.00',
        ledgerBalance: '20.00',
      });
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  it('binds a concurrently reused key to exactly one request identity', async () => {
    const wallet = await fixture('0.00');
    const apps = await concurrentApplications(2);
    const key = `identity-race-${wallet.playerId}`;
    try {
      const responses = await Promise.all(
        [10, 11].map((amount, index) =>
          request(apps[index].getHttpServer())
            .post(`/players/${wallet.playerId}/wallet/deposit`)
            .set('X-API-Key', 'test-api-key')
            .set('X-Idempotency-Key', key)
            .send({ amount, currency: wallet.currency }),
        ),
      );

      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = responses.find(({ status }) => status === 200);
      expect(winner).toBeDefined();
      expect(await probe.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
      expect(await walletReconciliation(probe, wallet)).toEqual({
        storedBalance: winner?.body.balance,
        ledgerBalance: winner?.body.balance,
      });
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  it('does not serialize independent wallets through a process-local lock', async () => {
    const first = await fixture('10.00');
    const second = await fixture('10.00');
    const apps = await concurrentApplications(2);
    try {
      const responses = await Promise.all([
        debit(apps[0], first, 10, `independent-${first.playerId}`),
        debit(apps[1], second, 10, `independent-${second.playerId}`),
      ]);

      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      expect((await walletReconciliation(probe, first)).storedBalance).toBe('0.00');
      expect((await walletReconciliation(probe, second)).storedBalance).toBe('0.00');
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  it('credits at most one of twenty simultaneous wins for one bet', async () => {
    const wallet = await fixture('100.00');
    const setupApp = await createTestApplication();
    const bet = await request(setupApp.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/bet`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `settlement-bet-${wallet.playerId}`)
      .send({ amount: 10, currency: wallet.currency, gameId: 'settlement-game' });
    await setupApp.close();
    expect(bet.status).toBe(200);

    const apps = await concurrentApplications(20);
    try {
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          request(apps[index % 2].getHttpServer())
            .post(`/players/${wallet.playerId}/wallet/win`)
            .set('X-API-Key', 'test-api-key')
            .set('X-Idempotency-Key', `settlement-${index}-${wallet.playerId}`)
            .send({
              amount: 20,
              currency: wallet.currency,
              betTransactionId: bet.body.transaction.id,
            }),
        ),
      );

      expect(responses.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(responses.filter(({ status }) => status === 400)).toHaveLength(19);
      expect(await probe.transaction.count({ where: { walletId: wallet.walletId, type: 'WIN' } })).toBe(1);
      expect(await walletReconciliation(probe, wallet)).toEqual({
        storedBalance: '110.00',
        ledgerBalance: '110.00',
      });
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  // Win and rollback both take Transaction -> Wallet; deposit/withdraw/bet take Wallet -> INSERT,
  // and an INSERT locks no existing ledger row. The orders therefore cannot form a cycle. These two
  // tests exercise the claim rather than leaving it as prose in DESIGN.md.
  it('settles or reverses a contested bet exactly once without deadlocking', async () => {
    const wallet = await fixture('100.00');
    const setupApp = await createTestApplication();
    const bet = await request(setupApp.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/bet`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `contested-bet-${wallet.playerId}`)
      .send({ amount: 10, currency: wallet.currency, gameId: 'contested-game' });
    await setupApp.close();
    expect(bet.status).toBe(200);

    const apps = await concurrentApplications(2);
    try {
      const [win, rollback] = await Promise.all([
        request(apps[0].getHttpServer())
          .post(`/players/${wallet.playerId}/wallet/win`)
          .set('X-API-Key', 'test-api-key')
          .set('X-Idempotency-Key', `contested-win-${wallet.playerId}`)
          .send({ amount: 20, currency: wallet.currency, betTransactionId: bet.body.transaction.id }),
        request(apps[1].getHttpServer())
          .post(`/players/${wallet.playerId}/wallet/rollback/${bet.body.transaction.id}`)
          .set('X-API-Key', 'test-api-key')
          .set('X-Idempotency-Key', `contested-rollback-${wallet.playerId}`),
      ]);

      // Whichever lands first, the other must be refused on business grounds, never by a deadlock.
      expect([win.status, rollback.status].sort()).toEqual([200, 400]);
      expect([500, 503]).not.toContain(win.status);
      expect([500, 503]).not.toContain(rollback.status);
      await assertWalletReconciled(probe, wallet);
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  it('does not cycle when a rollback and a debit contend for one wallet', async () => {
    const wallet = await fixture('100.00');
    const setupApp = await createTestApplication();
    const deposit = await request(setupApp.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/deposit`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `cycle-deposit-${wallet.playerId}`)
      .send({ amount: 50, currency: wallet.currency });
    await setupApp.close();
    expect(deposit.status).toBe(200);

    const apps = await concurrentApplications(2);
    try {
      const [reversal, withdrawal] = await Promise.all([
        request(apps[0].getHttpServer())
          .post(`/players/${wallet.playerId}/wallet/rollback/${deposit.body.transaction.id}`)
          .set('X-API-Key', 'test-api-key')
          .set('X-Idempotency-Key', `cycle-rollback-${wallet.playerId}`),
        debit(apps[1], wallet, 10, `cycle-debit-${wallet.playerId}`),
      ]);

      expect([500, 503]).not.toContain(reversal.status);
      expect([500, 503]).not.toContain(withdrawal.status);
      await assertWalletReconciled(probe, wallet);
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });
});
