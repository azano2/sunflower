import { Logger } from '@nestjs/common';
import { WalletOperationLogger } from '../src/wallet/wallet-operation.logger';

describe('WalletOperationLogger', () => {
  it('emits only the supplied safe operation metadata', () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const logger = new WalletOperationLogger();
    const record = {
      event: 'wallet_operation' as const,
      operation: 'DEPOSIT' as const,
      playerId: 'player-1',
      httpStatus: 200,
      outcome: 'COMPLETED',
      durationMs: 12,
      transactionId: 'transaction-1',
      retryClassification: 'executed' as const,
    };

    logger.record(record);

    expect(log).toHaveBeenCalledWith(record);
    expect(Object.keys(log.mock.calls[0][0] as object).sort()).toEqual(
      Object.keys(record).sort(),
    );
    log.mockRestore();
  });
});
