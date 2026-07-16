import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  cleanupWalletFixture,
  createWalletFixture,
  WalletFixture,
} from './helpers/test-db';

const prisma = new PrismaClient();
const fixtures: WalletFixture[] = [];

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await cleanupWalletFixture(prisma, fixture.playerId);
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function fixture(): Promise<WalletFixture> {
  const created = await createWalletFixture(prisma);
  fixtures.push(created);
  return created;
}

describe('wallet persistence invariants', () => {
  it('stores idempotency results without HTTP-specific columns', async () => {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'IdempotencyRecord'
    `;
    const names = columns.map(({ column_name }) => column_name);

    expect(names).toContain('result');
    expect(names).not.toContain('httpStatus');
    expect(names).not.toContain('responseBody');
  });

  it('rejects a stored wallet balance below zero', async () => {
    const wallet = await fixture();

    await expect(
      prisma.wallet.update({
        where: { id: wallet.walletId },
        data: { balance: new Prisma.Decimal('-0.01') },
      }),
    ).rejects.toBeDefined();
  });

  it('rejects a transaction amount equal to zero', async () => {
    const wallet = await fixture();

    await expect(
      prisma.transaction.create({
        data: {
          walletId: wallet.walletId,
          type: 'DEPOSIT',
          amount: new Prisma.Decimal('0.00'),
        },
      }),
    ).rejects.toBeDefined();
  });

  it('allows only one durable identity for an idempotency key', async () => {
    const key = `persistence-${randomUUID()}`;

    await prisma.$executeRaw`
      INSERT INTO "IdempotencyRecord"
        ("key", "operation", "playerId", "currency", "requestHash", "status", "createdAt")
      VALUES
        (${key}, 'DEPOSIT'::"WalletOperation", 'player-a', 'SC', ${'a'.repeat(64)},
         'PROCESSING'::"IdempotencyStatus", CURRENT_TIMESTAMP)
    `;

    await expect(
      prisma.$executeRaw`
        INSERT INTO "IdempotencyRecord"
          ("key", "operation", "playerId", "currency", "requestHash", "status", "createdAt")
        VALUES
          (${key}, 'DEPOSIT'::"WalletOperation", 'player-b', 'SC', ${'b'.repeat(64)},
           'PROCESSING'::"IdempotencyStatus", CURRENT_TIMESTAMP)
      `,
    ).rejects.toBeDefined();

    await prisma.$executeRaw`DELETE FROM "IdempotencyRecord" WHERE "key" = ${key}`;
  });

  it('has the deterministic wallet history index', async () => {
    const indexes = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname = 'Transaction_walletId_createdAt_id_idx'
    `;

    expect(indexes).toHaveLength(1);
    expect(indexes[0].indexdef).toContain('"walletId", "createdAt" DESC, id DESC');
  });

  it('allows one completed win reference per bet', async () => {
    const wallet = await fixture();
    const bet = await prisma.transaction.create({
      data: {
        walletId: wallet.walletId,
        type: 'BET',
        amount: new Prisma.Decimal('10.00'),
      },
    });
    await prisma.transaction.create({
      data: {
        walletId: wallet.walletId,
        type: 'WIN',
        amount: new Prisma.Decimal('20.00'),
        referenceId: bet.id,
      },
    });

    await expect(
      prisma.transaction.create({
        data: {
          walletId: wallet.walletId,
          type: 'WIN',
          amount: new Prisma.Decimal('30.00'),
          referenceId: bet.id,
        },
      }),
    ).rejects.toBeDefined();
  });
});
