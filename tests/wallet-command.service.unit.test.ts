import { Prisma } from '@prisma/client';
import type { WalletBalanceCache } from '../src/wallet/ports/wallet-balance-cache';
import type { WalletRepository } from '../src/wallet/ports/wallet-repository';
import type { WalletCommandProcessor } from '../src/wallet/wallet-command.processor';
import { walletErrors } from '../src/wallet/wallet.errors';
import { WalletCommandService } from '../src/wallet/wallet-command.service';
import { WalletCommandCoordinator } from '../src/wallet/wallet-command.coordinator';
import { WalletQueryService } from '../src/wallet/wallet-query.service';

describe('WalletCommandService repository boundary', () => {
  it('reads a balance through the repository without a database', async () => {
    const repository = repositoryStub();
    const cache = balanceCacheStub();
    const service = new WalletQueryService(repository, cache);

    const result = await service.getBalance('player-1', 'SC');

    expect(result).toEqual({
      kind: 'success',
      body: { currency: 'SC', balance: '125.50' },
    });
    expect(repository.findWallet).toHaveBeenCalledWith('player-1', 'SC');
    expect(cache.put).toHaveBeenCalledWith(
      { playerId: 'player-1', currency: 'SC' },
      '125.50',
    );
  });

  it('orchestrates a deposit through a transaction-scoped repository', async () => {
    const repository = repositoryStub();
    const cache = balanceCacheStub();
    const walletCommands = createWalletCommandService(repository, cache);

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
    expect(cache.invalidate).toHaveBeenCalledWith({ playerId: 'player-1', currency: 'SC' });
  });

  it('does not translate a cache failure into an idempotency conflict response', async () => {
    const repository = repositoryStub();
    const cache = balanceCacheStub();
    const cacheFailure = walletErrors.idempotencyConflict();
    jest.mocked(cache.invalidate).mockRejectedValue(cacheFailure);
    const walletCommands = createWalletCommandService(repository, cache);

    await expect(
      walletCommands.deposit({
        operation: 'DEPOSIT',
        playerId: 'player-1',
        currency: 'SC',
        amount: 10,
        idempotencyKey: 'deposit-key',
      }),
    ).rejects.toBe(cacheFailure);
  });
});

function createWalletCommandService(
  repository: WalletRepository,
  cache: WalletBalanceCache,
): WalletCommandService {
  const commandProcessor = {
    process: jest.fn(
      async (
        _idempotencyKey,
        _requestIdentity,
        handler: (repository: WalletRepository) => Promise<unknown>,
      ) => handler(repository),
    ),
  } as unknown as WalletCommandProcessor;
  return new WalletCommandService(
    repository,
    new WalletCommandCoordinator(commandProcessor, cache),
  );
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

function balanceCacheStub(): WalletBalanceCache {
  return {
    get: jest.fn().mockResolvedValue(null),
    put: jest.fn().mockResolvedValue(undefined),
    invalidate: jest.fn().mockResolvedValue(undefined),
  };
}
