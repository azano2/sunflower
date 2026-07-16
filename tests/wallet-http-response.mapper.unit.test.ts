import { HttpStatus } from '@nestjs/common';
import { WalletHttpResponseMapper } from '../src/wallet/wallet-http-response.mapper';
import { walletErrors } from '../src/wallet/wallet.errors';
import { walletFailure } from '../src/wallet/wallet-operation-results';

describe('WalletHttpResponseMapper', () => {
  it('maps a missing-wallet result to the HTTP not-found contract', () => {
    const response = new WalletHttpResponseMapper().toHttpResponse(
      walletFailure(walletErrors.walletNotFound()),
    );

    expect(response).toEqual({
      status: HttpStatus.NOT_FOUND,
      body: {
        error: 'WALLET_NOT_FOUND',
        message: 'Wallet was not found for the requested currency',
      },
    });
  });

  it('maps rate limiting metadata to the Retry-After header', () => {
    const response = new WalletHttpResponseMapper().toHttpResponse(
      walletFailure(walletErrors.rateLimited(3)),
    );

    expect(response.headers).toEqual({ 'Retry-After': '3' });
  });

  it('rejects malformed stored command responses', () => {
    expect(() =>
      new WalletHttpResponseMapper().toCommandResult(200, { unexpected: true }),
    ).toThrow(
      expect.objectContaining({
        details: expect.objectContaining({ code: 'TEMPORARY_UNAVAILABLE' }),
      }),
    );
  });
});
