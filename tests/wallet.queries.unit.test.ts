import { Prisma } from '@prisma/client';
import { appendTransaction, type WalletClient } from '../src/wallet/wallet.queries';
import { MoneyAmount } from '../src/wallet/wallet.money';

describe('appendTransaction error translation', () => {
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

    await expect(appendTransaction(clientRejecting(conflict), appendWin)).rejects.toMatchObject({
      details: { code: 'BET_ALREADY_SETTLED' },
    });
  });

  it('keeps the driver error as the cause, marking the transaction as already aborted', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: '6.0.0',
      meta: { target: ['referenceId'] },
    });

    await expect(appendTransaction(clientRejecting(conflict), appendWin)).rejects.toMatchObject({
      cause: conflict,
    });
  });

  it('propagates an unrelated persistence failure unchanged', async () => {
    const unexpectedFailure = new Error('connection lost');

    await expect(appendTransaction(clientRejecting(unexpectedFailure), appendWin)).rejects.toBe(
      unexpectedFailure,
    );
  });

  it('does not translate a different unique conflict', async () => {
    const otherConflict = new Prisma.PrismaClientKnownRequestError('unique conflict', {
      code: 'P2002',
      clientVersion: '6.0.0',
      meta: { target: ['idempotencyKey'] },
    });

    await expect(appendTransaction(clientRejecting(otherConflict), appendWin)).rejects.toBe(
      otherConflict,
    );
  });
});

function clientRejecting(error: Error): WalletClient {
  return {
    transaction: { create: jest.fn().mockRejectedValue(error) },
  } as unknown as WalletClient;
}
