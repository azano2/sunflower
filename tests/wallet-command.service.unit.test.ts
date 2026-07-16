import { Prisma } from '@prisma/client';
import type { WalletRepository } from '../src/wallet/ports/wallet-repository';
import type { WalletCommandProcessor } from '../src/wallet/wallet-command.processor';
import { WalletCommandService } from '../src/wallet/wallet-command.service';
import { WalletQueryService } from '../src/wallet/wallet-query.service';

describe('WalletCommandService repository boundary', () => {
  it('reads a balance through the repository without a database', async () => {
    const repository = repositoryStub();
    const service = new WalletQueryService(repository);

    const result = await service.getBalance('player-1', 'SC');

    expect(result).toEqual({
      kind: 'success',
      body: { currency: 'SC', balance: '125.50' },
    });
    expect(repository.findWallet).toHaveBeenCalledWith('player-1', 'SC');
  });

  it('orchestrates a deposit through a transaction-scoped repository', async () => {
    const repository = repositoryStub();
    const walletCommands = createWalletCommandService(repository);

    const result = await walletCommands.deposit({
      operation: 'DEPOSIT',
      playerId: 'player-1',
      currency: 'SC',
      amount: 10,
      idempotencyKey: 'deposit-key',
    });

    expect(result.kind).toBe('success');
    expect(repository.creditBalance).toHaveBeenCalledWith('wallet-1', expect.anything());
    expect(repository.appendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'wallet-1',
        type: 'DEPOSIT',
        idempotencyKey: 'deposit-key',
      }),
    );
  });

  it('returns player-not-found without looking up a wallet', async () => {
    const repository = repositoryStub();
    jest.mocked(repository.playerExists).mockResolvedValue(false);
    const walletCommands = createWalletCommandService(repository);

    const result = await walletCommands.deposit({
      operation: 'DEPOSIT',
      playerId: 'missing-player',
      currency: 'SC',
      amount: 10,
      idempotencyKey: 'missing-player-key',
    });

    expect(result).toMatchObject({
      kind: 'failure',
      error: { code: 'PLAYER_NOT_FOUND' },
    });
    expect(repository.findWallet).not.toHaveBeenCalled();
  });
});

function createWalletCommandService(repository: WalletRepository): WalletCommandService {
  const commandProcessor = {
    process: jest.fn(
      async (
        _idempotencyKey,
        _requestIdentity,
        handler: (repository: WalletRepository) => Promise<unknown>,
      ) => handler(repository),
    ),
  } as unknown as WalletCommandProcessor;
  return new WalletCommandService(repository, commandProcessor);
}

function repositoryStub(): WalletRepository {
  const wallet = {
    id: 'wallet-1',
    playerId: 'player-1',
    currency: 'SC',
    balance: new Prisma.Decimal('125.50'),
  };
  return {
    playerExists: jest.fn().mockResolvedValue(true),
    findWallet: jest.fn().mockResolvedValue(wallet),
    findTransactionCurrency: jest.fn(),
    listTransactions: jest.fn(),
    creditBalance: jest.fn().mockResolvedValue(new Prisma.Decimal('135.50')),
    debitBalanceIfSufficient: jest.fn(),
    lockTransaction: jest.fn(),
    lockReversibleTransaction: jest.fn(),
    hasCompletedWin: jest.fn(),
    hasCompletedRollback: jest.fn(),
    appendTransaction: jest.fn().mockResolvedValue({
      id: 'transaction-1',
      walletId: 'wallet-1',
      type: 'DEPOSIT',
      amount: new Prisma.Decimal('10.00'),
      status: 'COMPLETED',
      referenceId: null,
      createdAt: new Date('2026-07-15T00:00:00.000Z'),
    }),
  };
}
