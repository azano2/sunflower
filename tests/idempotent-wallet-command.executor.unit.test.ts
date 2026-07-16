import { IdempotentWalletCommandExecutor } from '../src/wallet/idempotent-wallet-command.executor';
import type {
  StoredWalletCommand,
  WalletTransactionRepository,
} from '../src/wallet/ports/wallet-command.repository';
import { WalletCommandRepository } from '../src/wallet/ports/wallet-command.repository';
import type {
  RequestIdentity,
  StoredWalletCommandResult,
  WalletCommandResult,
} from '../src/wallet/wallet.types';

const identity: RequestIdentity = {
  operation: 'DEPOSIT',
  playerId: 'player-1',
  currency: 'SC',
  requestHash: 'a'.repeat(64),
};

const commandResult: WalletCommandResult = {
  transaction: {
    id: 'transaction-1',
    type: 'DEPOSIT',
    amount: '10.00',
    status: 'COMPLETED',
  },
  balance: '20.00',
};

class ExecutorRepository extends WalletCommandRepository {
  stored: StoredWalletCommand | null = null;
  claimedKey?: string;

  findStoredCommand(): Promise<StoredWalletCommand | null> {
    return Promise.resolve(this.stored);
  }

  findTransactionCurrency(): Promise<string | null> {
    return Promise.resolve(null);
  }

  async executeAtomically<T>(
    work: (transaction: WalletTransactionRepository) => Promise<T>,
  ): Promise<T> {
    const transaction = {
      claimIdempotencyKey: async (key: string) => {
        this.claimedKey = key;
      },
      storeCommandResult: async (_key: string, result: StoredWalletCommandResult) => {
        this.stored = { identity, result };
      },
    } as unknown as WalletTransactionRepository;
    return work(transaction);
  }
}

describe('IdempotentWalletCommandExecutor', () => {
  it('claims and stores the first successful command through the repository port', async () => {
    const repository = new ExecutorRepository();
    const executor = new IdempotentWalletCommandExecutor(repository);

    const execution = await executor.execute('key-1', identity, async () => commandResult);

    expect(execution).toEqual({ result: commandResult, resolution: 'executed' });
    expect(repository.claimedKey).toBe('key-1');
    expect(repository.stored?.result).toEqual({ kind: 'success', result: commandResult });
  });

  it('replays a stored domain rejection without invoking command work', async () => {
    const repository = new ExecutorRepository();
    repository.stored = {
      identity,
      result: {
        kind: 'rejection',
        error: { code: 'INSUFFICIENT_BALANCE', message: 'Insufficient funds' },
      },
    };
    const commandWork = jest.fn(async () => commandResult);

    await expect(
      new IdempotentWalletCommandExecutor(repository).execute('key-1', identity, commandWork),
    ).rejects.toMatchObject({
      details: { code: 'INSUFFICIENT_BALANCE' },
      resolution: 'replayed',
    });
    expect(commandWork).not.toHaveBeenCalled();
  });
});
