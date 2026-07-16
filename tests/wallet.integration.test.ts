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
import { createTestApplication } from './helpers/test-app';

let app: INestApplication;
let prisma: PrismaService;
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  app = await createTestApplication();
  prisma = app.get(PrismaService);
});

afterEach(async () => {
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS test_reject_wallet_transaction ON "Transaction"');
  await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS test_reject_wallet_transaction()');
  for (const fixture of fixtures.splice(0)) {
    await assertWalletReconciled(prisma, fixture);
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
});

afterAll(async () => {
  await app.close();
});

async function fixture(balance = '1000.00'): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma, { balance });
  fixtures.push(created);
  return created;
}

function post(wallet: WalletFixture, operation: string, body: object, key: string) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/${operation}`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', key)
    .send(body);
}

async function createBet(wallet: WalletFixture, amount = 10): Promise<string> {
  const response = await post(
    wallet,
    'bet',
    { amount, currency: wallet.currency, gameId: 'integration-game' },
    `setup-bet-${wallet.playerId}-${wallet.currency}`,
  );
  expect(response.status).toBe(200);
  return response.body.transaction.id;
}

describe('wallet money movement integration', () => {
  it('allows an exact-balance withdrawal and reaches zero', async () => {
    const wallet = await fixture('10.00');
    const response = await post(
      wallet,
      'withdraw',
      { amount: 10, currency: wallet.currency },
      `exact-${wallet.playerId}`,
    );

    expect(response.status).toBe(200);
    expect(response.body.balance).toBe('0.00');
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '0.00',
      ledgerBalance: '0.00',
    });
  });

  it.each(['withdraw', 'bet'])('rejects a one-cent-short %s without a ledger effect', async (operation) => {
    const wallet = await fixture('9.99');
    const body = {
      amount: 10,
      currency: wallet.currency,
      ...(operation === 'bet' ? { gameId: 'game-1' } : {}),
    };
    const response = await post(wallet, operation, body, `short-${operation}-${wallet.playerId}`);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INSUFFICIENT_BALANCE',
      message:
        operation === 'withdraw'
          ? 'Wallet balance is insufficient for this withdrawal'
          : 'Wallet balance is insufficient for this operation',
    });
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(0);
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '9.99',
      ledgerBalance: '9.99',
    });
  });

  it('rolls back balance, ledger, and idempotency when ledger insertion fails', async () => {
    const wallet = await fixture();
    const key = `rollback-${wallet.playerId}`;
    await prisma.$executeRawUnsafe(`
      CREATE FUNCTION test_reject_wallet_transaction() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'injected ledger failure';
      END;
      $$ LANGUAGE plpgsql
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER test_reject_wallet_transaction
      BEFORE INSERT ON "Transaction"
      FOR EACH ROW EXECUTE FUNCTION test_reject_wallet_transaction()
    `);

    const response = await post(
      wallet,
      'deposit',
      { amount: 10, currency: wallet.currency },
      key,
    );

    expect([500, 503]).toContain(response.status);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(0);
    expect(await prisma.idempotencyRecord.findUnique({ where: { key } })).toBeNull();
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '1000.00',
      ledgerBalance: '1000.00',
    });
  });

  it('reconciles a deposit, withdrawal, and bet from durable ledger effects', async () => {
    const wallet = await fixture('100.00');
    const responses = [
      await post(wallet, 'deposit', { amount: 20, currency: wallet.currency }, `d-${wallet.playerId}`),
      await post(wallet, 'withdraw', { amount: 15, currency: wallet.currency }, `w-${wallet.playerId}`),
      await post(
        wallet,
        'bet',
        { amount: 5, currency: wallet.currency, gameId: 'game-2' },
        `b-${wallet.playerId}`,
      ),
    ];

    for (const response of responses) {
      expect(response.status).toBe(200);
    }
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '100.00',
      ledgerBalance: '100.00',
    });
  });
});

describe('win settlement integration', () => {
  it('stores one referenced win and reconciles its exact credit', async () => {
    const wallet = await fixture('100.00');
    const betTransactionId = await createBet(wallet);
    const response = await post(
      wallet,
      'win',
      { amount: 20, currency: wallet.currency, betTransactionId },
      `valid-win-${wallet.playerId}`,
    );
    const wins = await prisma.transaction.findMany({
      where: { walletId: wallet.walletId, type: 'WIN' },
    });

    expect(response.status).toBe(200);
    expect(wins).toHaveLength(1);
    expect(wins[0].referenceId).toBe(betTransactionId);
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '110.00',
      ledgerBalance: '110.00',
    });
  });

  it('rejects a deposit reference as BET_NOT_FOUND without credit', async () => {
    const wallet = await fixture('100.00');
    const deposit = await post(
      wallet,
      'deposit',
      { amount: 10, currency: wallet.currency },
      `setup-deposit-${wallet.playerId}`,
    );
    const response = await post(
      wallet,
      'win',
      { amount: 20, currency: wallet.currency, betTransactionId: deposit.body.transaction.id },
      `deposit-reference-${wallet.playerId}`,
    );

    expect(response.status).toBe(404);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId, type: 'WIN' } })).toBe(0);
    expect(await walletReconciliation(prisma, wallet)).toEqual({
      storedBalance: '110.00',
      ledgerBalance: '110.00',
    });
  });

  it('rejects another player bet without changing either wallet', async () => {
    const target = await fixture('100.00');
    const other = await fixture('100.00');
    const otherBet = await createBet(other);
    const response = await post(
      target,
      'win',
      { amount: 20, currency: target.currency, betTransactionId: otherBet },
      `other-player-win-${target.playerId}`,
    );

    expect(response.status).toBe(404);
    expect((await walletReconciliation(prisma, target)).storedBalance).toBe('100.00');
    expect((await walletReconciliation(prisma, other)).storedBalance).toBe('90.00');
  });

  it('rejects a bet from another currency wallet owned by the same player', async () => {
    const wallet = await fixture('100.00');
    const gcWallet = await prisma.wallet.create({
      data: { playerId: wallet.playerId, currency: 'GC', balance: '100.00' },
    });
    const gcFixture: WalletFixture = {
      ...wallet,
      walletId: gcWallet.id,
      currency: 'GC',
      openingBalance: '100.00',
    };
    const gcBet = await createBet(gcFixture);
    const response = await post(
      wallet,
      'win',
      { amount: 20, currency: wallet.currency, betTransactionId: gcBet },
      `wrong-currency-win-${wallet.playerId}`,
    );

    expect(response.status).toBe(404);
    expect((await walletReconciliation(prisma, wallet)).storedBalance).toBe('100.00');
    expect((await walletReconciliation(prisma, gcFixture)).storedBalance).toBe('90.00');
  });
});
