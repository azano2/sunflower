import { HttpStatus } from '@nestjs/common';
import { walletErrors } from '../src/wallet/wallet.errors';
import { WalletHttpResponseWriter } from '../src/wallet/http/wallet-http-response.writer';

function responseHarness() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const setHeader = jest.fn();
  const response = { status, setHeader, locals: {} };
  return { response, status, json, setHeader };
}

describe('WalletHttpResponseWriter', () => {
  it('writes a successful command and exposes safe logging metadata', () => {
    const harness = responseHarness();
    const result = {
      transaction: {
        id: 't-1',
        type: 'DEPOSIT' as const,
        amount: '10.00',
        status: 'COMPLETED' as const,
      },
      balance: '20.00',
    };

    new WalletHttpResponseWriter().writeCommand(harness.response, {
      result,
      resolution: 'executed',
    });

    expect(harness.status).toHaveBeenCalledWith(HttpStatus.OK);
    expect(harness.json).toHaveBeenCalledWith(result);
    expect(harness.response.locals).toEqual({
      walletOperation: {
        resolution: 'executed',
        resultCode: 'COMPLETED',
        transactionId: 't-1',
      },
    });
  });

  it('writes a domain error with stable status, envelope, and retry header', () => {
    const harness = responseHarness();

    new WalletHttpResponseWriter().writeError(harness.response, walletErrors.rateLimited(3));

    expect(harness.status).toHaveBeenCalledWith(HttpStatus.TOO_MANY_REQUESTS);
    expect(harness.setHeader).toHaveBeenCalledWith('Retry-After', '3');
    expect(harness.json).toHaveBeenCalledWith({
      error: 'RATE_LIMITED',
      message: 'Wallet request rate limit exceeded',
    });
  });

  it('describes an unknown failure without exposing its message', () => {
    const response = new WalletHttpResponseWriter().describeError(new Error('database secret'));

    expect(response).toEqual({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { error: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });
});
