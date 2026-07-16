import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createRequestIdentity } from '../src/wallet/idempotency';
import { WalletCommandProcessor } from '../src/wallet/wallet-command.processor';
import { WalletOperationLogger } from '../src/wallet/wallet-operation.logger';
import { MoneyAmount } from '../src/wallet/wallet.money';
import { creditBalance } from '../src/wallet/wallet.queries';
import { walletErrors, WalletDomainError } from '../src/wallet/wallet.errors';
import { WalletCommandService } from '../src/wallet/wallet-command.service';
import { WalletHttpResponseMapper } from '../src/wallet/wallet-http-response.mapper';
import type { WalletTransactionResponse } from '../src/wallet/wallet.types';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  assertWalletReconciled,
  cleanupWalletFixture,
  createWalletFixture,
  WalletFixture,
} from './helpers/test-db';
import { createTestApplication, expectFixedMoney } from './helpers/test-app';

const prisma = new PrismaService();
const operationLogger = {
  record: jest.fn(),
} as unknown as WalletOperationLogger;
const commandProcessor = new WalletCommandProcessor(
  prisma,
  operationLogger,
  new WalletHttpResponseMapper(),
);
const walletCommands = new WalletCommandService(prisma, commandProcessor);
const fixtures: WalletFixture[] = [];
let app: INestApplication;

const success: WalletTransactionResponse = {
  transaction: {
    id: 'transaction-1',
    type: 'DEPOSIT',
    amount: '10.00',
    status: 'COMPLETED',
  },
  balance: '1010.00',
};

const rejected = walletErrors.insufficientBalance();

beforeAll(async () => {
  await prisma.$connect();
  app = await createTestApplication();
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await assertWalletReconciled(prisma, fixture);
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
  jest.clearAllMocks();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

async function fixture(balance = '1000.00'): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma, { balance });
  fixtures.push(created);
  return created;
}

function identity(playerId: string, amount = 10) {
  return createRequestIdentity({
    operation: 'DEPOSIT',
    playerId,
    currency: 'SC',
    amount: MoneyAmount.from(amount),
  });
}

describe('idempotent transaction execution', () => {
  it('stores the exact public success from the command processor', async () => {
    const wallet = await fixture();
    const key = `claim-${randomUUID()}`;

    const result = await commandProcessor.execute(
      key,
      identity(wallet.playerId),
      async () => success,
    );
    const stored = await prisma.idempotencyRecord.findUnique({ where: { key } });

    expect(result).toEqual(success);
    expect(stored).toMatchObject({
      status: 'COMPLETED',
      httpStatus: 200,
      responseBody: success,
    });
    expect(operationLogger.record).toHaveBeenCalledWith({
      event: 'wallet_operation',
      operation: 'DEPOSIT',
      playerId: wallet.playerId,
      httpStatus: 200,
      resultCode: 'COMPLETED',
      durationMs: expect.any(Number),
      transactionId: 'transaction-1',
      resolution: 'executed',
    });
    expect(JSON.stringify((operationLogger.record as jest.Mock).mock.calls)).not.toContain(key);
  });

  it('stores deterministic domain rejection for exact replay', async () => {
    const wallet = await fixture();
    const key = `rejection-${randomUUID()}`;
    const reject = () => Promise.reject(walletErrors.insufficientBalance());

    await expect(
      commandProcessor.execute(key, identity(wallet.playerId), reject),
    ).rejects.toMatchObject({ details: { code: 'INSUFFICIENT_BALANCE' } });

    const secondWork = jest.fn(async () => success);
    await expect(
      commandProcessor.execute(key, identity(wallet.playerId), secondWork),
    ).rejects.toMatchObject({ details: { code: 'INSUFFICIENT_BALANCE' } });
    const stored = await prisma.idempotencyRecord.findUnique({ where: { key } });

    expect(secondWork).not.toHaveBeenCalled();
    expect(stored).toMatchObject({
      status: 'REJECTED',
      httpStatus: 400,
      responseBody: {
        error: rejected.details.code,
        message: rejected.details.message,
      },
    });
    expect(operationLogger.record).toHaveBeenCalledWith(
      expect.objectContaining({ resolution: 'replayed' }),
    );
  });

  it('returns a conflict when a completed key is bound to a changed payload', async () => {
    const wallet = await fixture();
    const key = `conflict-${randomUUID()}`;
    await commandProcessor.execute(
      key,
      identity(wallet.playerId),
      async () => success,
    );

    await expect(
      commandProcessor.execute(
        key,
        identity(wallet.playerId, 11),
        async () => success,
      ),
    ).rejects.toMatchObject({
      details: { code: 'IDEMPOTENCY_KEY_CONFLICT' },
    });
    expect(operationLogger.record).toHaveBeenCalledWith(
      expect.objectContaining({
        httpStatus: 409,
        resultCode: 'IDEMPOTENCY_KEY_CONFLICT',
        resolution: 'conflict',
      }),
    );
  });

  it('rolls back the claim and wallet write when infrastructure work fails', async () => {
    const wallet = await fixture();
    const key = `rollback-${randomUUID()}`;

    await expect(
      commandProcessor.execute(
        key,
        identity(wallet.playerId),
        async (client) => {
          await creditBalance(client, wallet.walletId, MoneyAmount.from(10));
          throw new Error('injected infrastructure failure');
        },
      ),
    ).rejects.toThrow('injected infrastructure failure');

    const storedWallet = await prisma.wallet.findUniqueOrThrow({
      where: { id: wallet.walletId },
    });
    const storedClaim = await prisma.idempotencyRecord.findUnique({ where: { key } });

    expect(storedWallet.balance.toFixed(2)).toBe(wallet.openingBalance);
    expect(storedClaim).toBeNull();
  });
});

describe('idempotent HTTP commands', () => {
  it('replays the exact sequential deposit response with one effect', async () => {
    const wallet = await fixture();
    const key = `http-sequential-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post(`/players/${wallet.playerId}/wallet/deposit`)
        .set('X-API-Key', 'test-api-key')
        .set('X-Idempotency-Key', key)
        .send({ amount: 10, currency: wallet.currency });

    const first = await send();
    const second = await send();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
  });

  it('replays a stored rejection without re-running the command', async () => {
    const wallet = await fixture();
    const key = `stored-rejection-${randomUUID()}`;
    const requestIdentity = identity(wallet.playerId);
    await prisma.idempotencyRecord.create({
      data: {
        key,
        ...requestIdentity,
        status: 'REJECTED',
        httpStatus: 400,
        responseBody: {
          error: 'INSUFFICIENT_BALANCE',
          message: 'Wallet balance is insufficient for this operation',
        },
        completedAt: new Date(),
      },
    });

    const response = await request(app.getHttpServer())
      .post(`/players/${wallet.playerId}/wallet/deposit`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', key)
      .send({ amount: 10, currency: wallet.currency });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INSUFFICIENT_BALANCE',
      message: 'Wallet balance is insufficient for this operation',
    });
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(0);
  });

  it('preserves the maximum supported amount in response, ledger, balance, and replay', async () => {
    const wallet = await fixture();
    const key = `http-maximum-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post(`/players/${wallet.playerId}/wallet/deposit`)
        .set('X-API-Key', 'test-api-key')
        .set('X-Idempotency-Key', key)
        .send({ amount: 1_000_000_000, currency: wallet.currency });

    const first = await send();
    const replay = await send();
    const transactions = await prisma.transaction.findMany({
      where: { walletId: wallet.walletId },
    });
    const storedWallet = await prisma.wallet.findUniqueOrThrow({
      where: { id: wallet.walletId },
    });

    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(transactions).toHaveLength(1);
    expectFixedMoney(first.body.transaction.amount, '1000000000.00');
    expectFixedMoney(first.body.balance, '1000001000.00');
    expect(transactions[0].amount.toFixed(2)).toBe('1000000000.00');
    expect(storedWallet.balance.toFixed(2)).toBe('1000001000.00');
  });

  it('converges twenty concurrent identical deposits on one response and effect', async () => {
    const wallet = await fixture();
    const key = `http-concurrent-${randomUUID()}`;
    const requests = Array.from({ length: 20 }, () =>
      request(app.getHttpServer())
        .post(`/players/${wallet.playerId}/wallet/deposit`)
        .set('X-API-Key', 'test-api-key')
        .set('X-Idempotency-Key', key)
        .send({ amount: 10, currency: wallet.currency }),
    );

    const settled = await Promise.allSettled(requests);
    const rejectedRequests = settled.filter((result) => result.status === 'rejected');
    const responses = settled
      .filter((result) => result.status === 'fulfilled')
      .map((result) => result.value);

    expect(rejectedRequests).toEqual([]);
    expect(responses).toHaveLength(20);
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(new Set(responses.map((response) => response.body.transaction.id)).size).toBe(1);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
  });

  it('scopes an idempotency key globally, not per player', async () => {
    const first = await fixture();
    const second = await fixture();
    const key = `shared-key-${randomUUID()}`;
    const send = (wallet: WalletFixture) =>
      request(app.getHttpServer())
        .post(`/players/${wallet.playerId}/wallet/deposit`)
        .set('X-API-Key', 'test-api-key')
        .set('X-Idempotency-Key', key)
        .send({ amount: 10, currency: wallet.currency });

    expect((await send(first)).status).toBe(200);
    const collision = await send(second);

    // The key is a primary key, so its namespace is the service. A second player reusing it is a
    // conflict rather than a separate command: refusing beats guessing which player meant what.
    expect(collision.status).toBe(409);
    expect(collision.body.error).toBe('IDEMPOTENCY_KEY_CONFLICT');
    expect(await prisma.transaction.count({ where: { walletId: second.walletId } })).toBe(0);
  });

  it('binds a rejected win to its key so the rejection replays', async () => {
    const wallet = await fixture();
    const key = `rejected-win-${randomUUID()}`;
    const attempt = () =>
      walletCommands.win({
        operation: 'WIN',
        playerId: wallet.playerId,
        currency: wallet.currency,
        amount: 10,
        betTransactionId: 'missing-bet',
        idempotencyKey: key,
      });

    // BET_NOT_FOUND is raised by application logic, so its transaction stays healthy and stores the
    // rejection inline. (The constraint-raised path, which aborts its own transaction and must be
    // re-stored in a fresh one, is covered at the unit level in wallet.queries.unit.test.ts.)
    await expect(attempt()).rejects.toMatchObject({ details: { code: 'BET_NOT_FOUND' } });
    await expect(attempt()).rejects.toMatchObject({ details: { code: 'BET_NOT_FOUND' } });

    const stored = await prisma.idempotencyRecord.findUnique({ where: { key } });
    expect(stored).toMatchObject({ status: 'REJECTED', httpStatus: 404 });
  });

  it('returns 409 when an HTTP key is reused with a changed amount', async () => {
    const wallet = await fixture();
    const key = `http-conflict-${randomUUID()}`;
    const endpoint = `/players/${wallet.playerId}/wallet/deposit`;
    await request(app.getHttpServer())
      .post(endpoint)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', key)
      .send({ amount: 10, currency: wallet.currency });

    const conflict = await request(app.getHttpServer())
      .post(endpoint)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', key)
      .send({ amount: 11, currency: wallet.currency });

    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({
      error: 'IDEMPOTENCY_KEY_CONFLICT',
      message: 'Idempotency key was already used for a different request',
    });
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
  });

  it('replays a stored insufficient-balance result after funds later arrive', async () => {
    const wallet = await fixture('0.00');
    const withdrawKey = `rejected-http-${randomUUID()}`;
    const endpoint = `/players/${wallet.playerId}/wallet`;
    const withdraw = () =>
      request(app.getHttpServer())
        .post(`${endpoint}/withdraw`)
        .set('X-API-Key', 'test-api-key')
        .set('X-Idempotency-Key', withdrawKey)
        .send({ amount: 5, currency: wallet.currency });

    const rejectedBeforeDeposit = await withdraw();
    await request(app.getHttpServer())
      .post(`${endpoint}/deposit`)
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `later-deposit-${randomUUID()}`)
      .send({ amount: 10, currency: wallet.currency })
      .expect(200);
    const replayedAfterDeposit = await withdraw();

    expect(rejectedBeforeDeposit.status).toBe(400);
    expect(replayedAfterDeposit.status).toBe(400);
    expect(replayedAfterDeposit.body).toEqual(rejectedBeforeDeposit.body);
    expect(await prisma.transaction.count({ where: { walletId: wallet.walletId } })).toBe(1);
    expect((await prisma.wallet.findUniqueOrThrow({ where: { id: wallet.walletId } })).balance.toFixed(2)).toBe(
      '10.00',
    );
  });

  it('returns a stable transient result and allows the same key to retry after lock timeout', async () => {
    const wallet = await fixture('10.00');
    const key = `timeout-${randomUUID()}`;
    let releaseLock!: () => void;
    let announceLock!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      announceLock = resolve;
    });
    const holdLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holder = prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "Wallet" WHERE "id" = ${wallet.walletId} FOR UPDATE`;
      announceLock();
      await holdLock;
    });
    await lockAcquired;
    process.env.WALLET_LOCK_TIMEOUT_MS = '50';
    const attempt = walletCommands.withdraw({
      operation: 'WITHDRAWAL',
      playerId: wallet.playerId,
      currency: wallet.currency,
      amount: 5,
      idempotencyKey: key,
    });
    const releaseTimer = setTimeout(releaseLock, 200);

    try {
      await expect(attempt).rejects.toMatchObject({
        details: { code: 'TEMPORARY_UNAVAILABLE' },
      });
    } finally {
      clearTimeout(releaseTimer);
      releaseLock();
      await holder;
      delete process.env.WALLET_LOCK_TIMEOUT_MS;
    }

    const retry = await walletCommands.withdraw({
      operation: 'WITHDRAWAL',
      playerId: wallet.playerId,
      currency: wallet.currency,
      amount: 5,
      idempotencyKey: key,
    });
    expect(retry.transaction.type).toBe('WITHDRAWAL');
  });
});
