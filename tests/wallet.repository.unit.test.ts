import { Prisma } from '@prisma/client';
import { PrismaWalletRepository } from '../src/wallet/infrastructure/prisma/prisma-wallet.repository';
import { MoneyAmount } from '../src/wallet/wallet.money';
import type { PrismaService } from '../src/prisma/prisma.service';

describe('PrismaWalletRepository error translation', () => {
  const appendWin = {
    walletId: 'wallet-1',
    type: 'WIN' as const,
    amount: MoneyAmount.from(5),
    idempotencyKey: 'key-1',
    referenceId: 'bet-1',
  };

  it('translates the completed-win reference conflict to a domain error', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: '6.0.0',
      meta: { target: ['referenceId'] },
    });
    const repository = repositoryRejecting(conflict);

    await expect(repository.appendTransaction(appendWin)).rejects.toMatchObject({
      details: { code: 'BET_ALREADY_SETTLED' },
    });
  });

  it('propagates an unrelated persistence failure unchanged', async () => {
    const unexpectedFailure = new Error('connection lost');
    const repository = repositoryRejecting(unexpectedFailure);

    await expect(repository.appendTransaction(appendWin)).rejects.toBe(unexpectedFailure);
  });

  it('does not translate a different unique conflict', async () => {
    const otherConflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: '6.0.0',
      meta: { target: ['idempotencyKey'] },
    });
    const repository = repositoryRejecting(otherConflict);

    await expect(repository.appendTransaction(appendWin)).rejects.toBe(otherConflict);
  });
});

function repositoryRejecting(error: Error): PrismaWalletRepository {
  const client = {
    transaction: { create: jest.fn().mockRejectedValue(error) },
  } as unknown as PrismaService;
  return new PrismaWalletRepository(client);
}
