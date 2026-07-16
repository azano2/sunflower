import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';

export interface WalletFixture {
  playerId: string;
  walletId: string;
  currency: string;
  openingBalance: string;
}

interface WalletFixtureOptions {
  balance?: string;
  currency?: string;
}

export interface WalletDurableState {
  balance: string;
  idempotencyCount: number;
  transactionCount: number;
}

export async function connectTestDatabase(): Promise<PrismaClient> {
  const prisma = new PrismaClient();
  await prisma.$connect();
  return prisma;
}

export async function createWalletFixture(
  prisma: PrismaClient,
  options: WalletFixtureOptions = {},
): Promise<WalletFixture> {
  const suffix = randomUUID();
  const currency = options.currency ?? 'SC';
  const openingBalance = options.balance ?? '1000.00';
  const player = await prisma.player.create({
    data: {
      email: `wallet-test-${suffix}@example.test`,
      name: `Wallet Test ${suffix}`,
      wallets: {
        create: { balance: new Prisma.Decimal(openingBalance), currency },
      },
    },
    include: { wallets: true },
  });

  return {
    playerId: player.id,
    walletId: player.wallets[0].id,
    currency,
    openingBalance,
  };
}

export async function cleanupWalletFixture(
  prisma: PrismaClient,
  playerId: string,
): Promise<void> {
  await prisma.$transaction([
    prisma.transaction.deleteMany({ where: { wallet: { playerId } } }),
    prisma.idempotencyRecord.deleteMany({ where: { playerId } }),
    prisma.wallet.deleteMany({ where: { playerId } }),
    prisma.player.deleteMany({ where: { id: playerId } }),
  ]);
}

export async function walletReconciliation(
  prisma: PrismaClient,
  fixture: WalletFixture,
): Promise<{ storedBalance: string; ledgerBalance: string }> {
  const wallet = await prisma.wallet.findUniqueOrThrow({ where: { id: fixture.walletId } });
  const transactions = await prisma.transaction.findMany({
    where: { walletId: fixture.walletId, status: 'COMPLETED' },
  });
  const transactionsById = new Map(
    transactions.map((transaction) => [transaction.id, transaction]),
  );
  const ledgerBalance = transactions.reduce((balance, transaction) => {
    let direction = ['DEPOSIT', 'WIN'].includes(transaction.type) ? 1 : -1;
    if (transaction.type === 'ROLLBACK') {
      const original = transaction.referenceId
        ? transactionsById.get(transaction.referenceId)
        : undefined;
      if (!original || original.type === 'ROLLBACK') {
        throw new Error(`Rollback ${transaction.id} has no reversible original transaction`);
      }
      direction = ['DEPOSIT', 'WIN'].includes(original.type) ? -1 : 1;
    }
    return balance.plus(transaction.amount.times(direction));
  }, new Prisma.Decimal(fixture.openingBalance));

  return {
    storedBalance: wallet.balance.toFixed(2),
    ledgerBalance: ledgerBalance.toFixed(2),
  };
}

export async function assertWalletReconciled(
  prisma: PrismaClient,
  fixture: WalletFixture,
): Promise<void> {
  const reconciliation = await walletReconciliation(prisma, fixture);
  if (reconciliation.storedBalance !== reconciliation.ledgerBalance) {
    throw new Error(
      `Wallet ${fixture.walletId} is not reconciled: stored ${reconciliation.storedBalance}, ledger ${reconciliation.ledgerBalance}`,
    );
  }
}

export async function walletDurableState(
  prisma: PrismaClient,
  fixture: WalletFixture,
  idempotencyKey?: string,
): Promise<WalletDurableState> {
  const [wallet, transactionCount, idempotencyCount] = await Promise.all([
    prisma.wallet.findUniqueOrThrow({ where: { id: fixture.walletId } }),
    prisma.transaction.count({ where: { walletId: fixture.walletId } }),
    prisma.idempotencyRecord.count({
      where: {
        playerId: fixture.playerId,
        ...(idempotencyKey ? { key: idempotencyKey } : {}),
      },
    }),
  ]);

  return {
    balance: wallet.balance.toFixed(2),
    idempotencyCount,
    transactionCount,
  };
}

export async function expectWalletDurableState(
  prisma: PrismaClient,
  fixture: WalletFixture,
  expected: WalletDurableState,
  idempotencyKey?: string,
): Promise<void> {
  expect(await walletDurableState(prisma, fixture, idempotencyKey)).toEqual(expected);
}
