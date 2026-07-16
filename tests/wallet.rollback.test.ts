import { INestApplication } from '@nestjs/common';
import { TransactionType } from '@prisma/client';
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

function rollback(
  wallet: WalletFixture,
  transactionId: string,
  idempotencyKey: string,
) {
  return request(app.getHttpServer())
    .post(`/players/${wallet.playerId}/wallet/rollback/${transactionId}`)
    .set('X-API-Key', 'test-api-key')
    .set('X-Idempotency-Key', idempotencyKey);
}

async function createTransaction(
  wallet: WalletFixture,
  type: Exclude<TransactionType, 'ROLLBACK'>,
): Promise<{ id: string; expectedBalanceAfterRollback: string }> {
  if (type === 'DEPOSIT') {
    const response = await postCommand(
      wallet,
      'deposit',
      { amount: 20, currency: wallet.currency },
      `setup-deposit-${wallet.playerId}`,
    );
    return { id: response.body.transaction.id, expectedBalanceAfterRollback: '100.00' };
  }
  if (type === 'WITHDRAWAL') {
    const response = await postCommand(
      wallet,
      'withdraw',
      { amount: 20, currency: wallet.currency },
      `setup-withdrawal-${wallet.playerId}`,
    );
    return { id: response.body.transaction.id, expectedBalanceAfterRollback: '100.00' };
  }
  const bet = await postCommand(
    wallet,
    'bet',
    { amount: 10, currency: wallet.currency, gameId: 'rollback-game' },
    `setup-bet-${wallet.playerId}`,
  );
  if (type === 'BET') {
    return { id: bet.body.transaction.id, expectedBalanceAfterRollback: '100.00' };
  }
  const win = await postCommand(
    wallet,
    'win',
    { amount: 20, currency: wallet.currency, betTransactionId: bet.body.transaction.id },
    `setup-win-${wallet.playerId}`,
  );
  return { id: win.body.transaction.id, expectedBalanceAfterRollback: '90.00' };
}

describe('compensating rollback', () => {
  it.each<TransactionType>(['DEPOSIT', 'WITHDRAWAL', 'BET', 'WIN'])(
    'reverses a completed %s with a new immutable ledger entry',
    async (type) => {
      const wallet = await fixture();
      const original = await createTransaction(wallet, type as Exclude<TransactionType, 'ROLLBACK'>);
      const before = await prisma.transaction.findUniqueOrThrow({ where: { id: original.id } });

      const response = await rollback(
        wallet,
        original.id,
        `rollback-${type}-${wallet.playerId}`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        transaction: {
          id: expect.any(String),
          type: 'ROLLBACK',
          amount: before.amount.toFixed(2),
          status: 'COMPLETED',
          referenceId: original.id,
        },
        balance: original.expectedBalanceAfterRollback,
      });
      const after = await prisma.transaction.findUniqueOrThrow({ where: { id: original.id } });
      expect(after).toEqual(before);
      expect(await walletReconciliation(prisma, wallet)).toEqual({
        storedBalance: original.expectedBalanceAfterRollback,
        ledgerBalance: original.expectedBalanceAfterRollback,
      });
    },
  );

  it('returns TRANSACTION_NOT_FOUND for an unknown transaction', async () => {
    const wallet = await fixture();
    const response = await rollback(wallet, 'unknown-transaction', `missing-${wallet.playerId}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'TRANSACTION_NOT_FOUND',
      message: 'Transaction was not found for this player',
    });
  });

  it('does not reveal or reverse another player transaction', async () => {
    const owner = await fixture();
    const attacker = await fixture();
    const original = await createTransaction(owner, 'DEPOSIT');

    const response = await rollback(attacker, original.id, `wrong-owner-${attacker.playerId}`);

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('TRANSACTION_NOT_FOUND');
    expect((await walletReconciliation(prisma, owner)).storedBalance).toBe('120.00');
    expect((await walletReconciliation(prisma, attacker)).storedBalance).toBe('100.00');
  });

  it('rejects a second rollback without another balance effect', async () => {
    const wallet = await fixture();
    const original = await createTransaction(wallet, 'WITHDRAWAL');
    await rollback(wallet, original.id, `first-rollback-${wallet.playerId}`);

    const response = await rollback(wallet, original.id, `second-rollback-${wallet.playerId}`);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'ALREADY_ROLLED_BACK',
      message: 'Transaction has already been rolled back',
    });
    expect(await prisma.transaction.count({
      where: { type: 'ROLLBACK', referenceId: original.id },
    })).toBe(1);
  });

  it('rejects rollback of a rollback transaction', async () => {
    const wallet = await fixture();
    const original = await createTransaction(wallet, 'WITHDRAWAL');
    const first = await rollback(wallet, original.id, `first-${wallet.playerId}`);

    const response = await rollback(
      wallet,
      first.body.transaction.id,
      `rollback-of-rollback-${wallet.playerId}`,
    );

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('TRANSACTION_NOT_REVERSIBLE');
  });

  it('rejects rollback of a bet that already has a win', async () => {
    const wallet = await fixture();
    const bet = await postCommand(
      wallet,
      'bet',
      { amount: 10, currency: wallet.currency, gameId: 'settled-game' },
      `bet-${wallet.playerId}`,
    );
    await postCommand(
      wallet,
      'win',
      { amount: 20, currency: wallet.currency, betTransactionId: bet.body.transaction.id },
      `win-${wallet.playerId}`,
    );

    const response = await rollback(
      wallet,
      bet.body.transaction.id,
      `settled-bet-rollback-${wallet.playerId}`,
    );

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'TRANSACTION_NOT_REVERSIBLE',
      message: 'Transaction cannot be rolled back in its current state',
    });
  });

  // The mirror of the test above. A rolled-back bet keeps status COMPLETED by design, so nothing on
  // the bet row itself marks it void; only the referencing ROLLBACK entry does. Settling it anyway
  // would refund the stake and pay the win.
  it('refuses to settle a bet that has already been rolled back', async () => {
    const wallet = await fixture();
    const bet = await postCommand(
      wallet,
      'bet',
      { amount: 10, currency: wallet.currency, gameId: 'voided-game' },
      `voided-bet-${wallet.playerId}`,
    );
    const reversal = await rollback(
      wallet,
      bet.body.transaction.id,
      `voided-bet-rollback-${wallet.playerId}`,
    );
    expect(reversal.status).toBe(200);

    const response = await postCommand(
      wallet,
      'win',
      { amount: 20, currency: wallet.currency, betTransactionId: bet.body.transaction.id },
      `voided-bet-win-${wallet.playerId}`,
    );

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'BET_ALREADY_SETTLED',
      message: 'The referenced bet was rolled back and cannot be settled',
    });
    // The stake came back and nothing else moved: the refund is not topped up by a payout.
    expect((await walletReconciliation(prisma, wallet)).storedBalance).toBe('100.00');
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId, type: 'WIN' } })).toBe(0);
  });

  it('rejects reversal of a credit when its funds have already been spent', async () => {
    const wallet = await fixture();
    const deposit = await createTransaction(wallet, 'DEPOSIT');
    await postCommand(
      wallet,
      'withdraw',
      { amount: 120, currency: wallet.currency },
      `spend-credit-${wallet.playerId}`,
    );

    const response = await rollback(
      wallet,
      deposit.id,
      `insufficient-rollback-${wallet.playerId}`,
    );

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INSUFFICIENT_BALANCE');
    expect((await walletReconciliation(prisma, wallet)).storedBalance).toBe('0.00');
  });

  it('replays the original rollback response for the same idempotency key', async () => {
    const wallet = await fixture();
    const original = await createTransaction(wallet, 'DEPOSIT');
    const key = `replay-rollback-${wallet.playerId}`;

    const first = await rollback(wallet, original.id, key);
    const replay = await rollback(wallet, original.id, key);

    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(await prisma.transaction.count({
      where: { type: 'ROLLBACK', referenceId: original.id },
    })).toBe(1);
  });

  it('binds the idempotency key to the original transaction', async () => {
    const wallet = await fixture();
    const firstOriginal = await createTransaction(wallet, 'DEPOSIT');
    const second = await postCommand(
      wallet,
      'deposit',
      { amount: 5, currency: wallet.currency },
      `second-deposit-${wallet.playerId}`,
    );
    const key = `bound-rollback-${wallet.playerId}`;
    await rollback(wallet, firstOriginal.id, key);

    const conflict = await rollback(wallet, second.body.transaction.id, key);

    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('IDEMPOTENCY_KEY_CONFLICT');
  });

  it('allows exactly one of twenty concurrent rollback requests', async () => {
    const wallet = await fixture();
    const original = await createTransaction(wallet, 'WITHDRAWAL');

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        rollback(wallet, original.id, `concurrent-rollback-${wallet.playerId}-${index}`),
      ),
    );

    expect(responses.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(responses.filter(({ body }) => body.error === 'ALREADY_ROLLED_BACK')).toHaveLength(19);
    expect(await prisma.transaction.count({
      where: { type: 'ROLLBACK', referenceId: original.id },
    })).toBe(1);
    expect((await walletReconciliation(prisma, wallet)).storedBalance).toBe('100.00');
  });
});

describe('rollback route contract', () => {
  it('requires the API key', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/player-id/wallet/rollback/transaction-id')
      .set('X-Idempotency-Key', 'rollback-key');

    expect(response.status).toBe(401);
  });

  it('requires a valid idempotency key', async () => {
    const wallet = await fixture();
    const response = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/rollback/transaction-id`)
      .set('X-API-Key', 'test-api-key');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});
