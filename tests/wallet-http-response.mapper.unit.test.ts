import { HttpStatus } from '@nestjs/common';
import { WalletHttpResponseMapper } from '../src/wallet/wallet-http-response.mapper';
import { walletErrors } from '../src/wallet/wallet.errors';

describe('WalletHttpResponseMapper', () => {
  it('maps a missing-wallet error to the HTTP not-found contract', () => {
    const response = new WalletHttpResponseMapper().presentError(
      walletErrors.walletNotFound().details,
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
    const response = new WalletHttpResponseMapper().presentError(
      walletErrors.rateLimited(3).details,
    );

    expect(response.headers).toEqual({ 'Retry-After': '3' });
  });

  it('presents a success body unchanged at 200', () => {
    const body = {
      transaction: {
        id: 't-1',
        type: 'DEPOSIT' as const,
        amount: '10.00',
        status: 'COMPLETED' as const,
      },
      balance: '20.00',
    };

    expect(new WalletHttpResponseMapper().presentSuccess(body)).toEqual({
      status: HttpStatus.OK,
      body,
    });
  });

  it.each([
    ['WALLET_NOT_FOUND', true],
    ['NOT_A_WALLET_ERROR', false],
  ])('recognises %s as a wallet error code: %p', (code, expected) => {
    expect(new WalletHttpResponseMapper().isWalletErrorCode(code)).toBe(expected);
  });
});
