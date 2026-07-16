import { Logger, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { ResolvedWalletDomainError, walletErrors } from '../src/wallet/wallet.errors';
import { WalletHttpResponseWriter } from '../src/wallet/http/wallet-http-response.writer';
import { WalletOperationLoggingInterceptor } from '../src/wallet/http/wallet-operation-logging.interceptor';

function context(responseLocals: object = {}): ExecutionContext {
  return {
    getHandler: () => commandHandler,
    switchToHttp: () => ({
      getRequest: () => ({ params: { id: 'player-1' } }),
      getResponse: () => ({ statusCode: 200, locals: responseLocals }),
    }),
  } as unknown as ExecutionContext;
}

function commandHandler(): void {
  return undefined;
}

describe('WalletOperationLoggingInterceptor', () => {
  const reflector = { get: jest.fn(() => 'DEPOSIT') } as unknown as Reflector;
  const interceptor = new WalletOperationLoggingInterceptor(
    reflector,
    new WalletHttpResponseWriter(),
  );

  afterEach(() => jest.restoreAllMocks());

  it.each(['executed', 'replayed', 'recovered'] as const)(
    'logs a successful %s execution using response metadata',
    async (resolution) => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const execution = {
        resolution,
        resultCode: 'COMPLETED',
        transactionId: 'transaction-1',
      } as const;

      await lastValueFrom(
        interceptor.intercept(context({ walletOperation: execution }), {
          handle: () => of(undefined),
        }),
      );

      expect(log).toHaveBeenCalledWith({
        event: 'wallet_operation',
        operation: 'DEPOSIT',
        playerId: 'player-1',
        httpStatus: 200,
        resultCode: 'COMPLETED',
        durationMs: expect.any(Number),
        transactionId: 'transaction-1',
        resolution,
      });
    },
  );

  it('logs a resolved domain rejection and rethrows it', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const error = new ResolvedWalletDomainError(walletErrors.idempotencyConflict(), 'conflict');

    await expect(
      lastValueFrom(
        interceptor.intercept(context(), { handle: () => throwError(() => error) }),
      ),
    ).rejects.toBe(error);

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        httpStatus: 409,
        resultCode: 'IDEMPOTENCY_KEY_CONFLICT',
        resolution: 'conflict',
      }),
    );
  });

  it('logs a retryable domain failure without exposing infrastructure details', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const error = new ResolvedWalletDomainError(
      walletErrors.temporarilyUnavailable(),
      'retryable',
    );

    await expect(
      lastValueFrom(
        interceptor.intercept(context(), { handle: () => throwError(() => error) }),
      ),
    ).rejects.toBe(error);

    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({
        httpStatus: 503,
        resultCode: 'TEMPORARY_UNAVAILABLE',
        resolution: 'retryable',
      }),
    );
  });

  it('logs an unexpected failure as a redacted failed operation', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const error = new Error('database secret');

    await expect(
      lastValueFrom(
        interceptor.intercept(context(), { handle: () => throwError(() => error) }),
      ),
    ).rejects.toBe(error);

    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({
        httpStatus: 500,
        resultCode: 'INTERNAL_ERROR',
        resolution: 'failed',
      }),
    );
    expect(JSON.stringify(logError.mock.calls)).not.toContain('database secret');
  });
});
