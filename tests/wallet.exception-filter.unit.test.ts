import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { walletErrors } from '../src/wallet/wallet.errors';
import { WalletExceptionFilter } from '../src/wallet/http/wallet-exception.filter';
import { WalletHttpResponseWriter } from '../src/wallet/http/wallet-http-response.writer';

const filter = new WalletExceptionFilter(new WalletHttpResponseWriter());

function responseHarness() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const setHeader = jest.fn();
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status, setHeader, locals: {} }) }),
  } as ArgumentsHost;
  return { host, status, json, setHeader };
}

describe('WalletExceptionFilter', () => {
  it('maps domain errors to their stable envelope', () => {
    const harness = responseHarness();
    filter.catch(walletErrors.betNotFound(), harness.host);

    expect(harness.status).toHaveBeenCalledWith(404);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'BET_NOT_FOUND',
      message: 'The referenced bet was not found',
    });
  });

  it('preserves standardized framework validation errors', () => {
    const harness = responseHarness();
    const error = new BadRequestException({ error: 'VALIDATION_ERROR', message: 'Invalid amount' });
    filter.catch(error, harness.host);

    expect(harness.status).toHaveBeenCalledWith(400);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'VALIDATION_ERROR',
      message: 'Invalid amount',
    });
  });

  it('preserves a safe message from standard framework errors', () => {
    const harness = responseHarness();
    filter.catch(new BadRequestException('Invalid request'), harness.host);

    expect(harness.status).toHaveBeenCalledWith(400);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'VALIDATION_ERROR',
      message: 'Invalid request',
    });
  });

  it('sets retry metadata supplied by a domain error', () => {
    const harness = responseHarness();
    filter.catch(walletErrors.rateLimited(3), harness.host);

    expect(harness.setHeader).toHaveBeenCalledWith('Retry-After', '3');
  });

  it('maps a transport-neutral temporary domain failure to service unavailable', () => {
    const harness = responseHarness();
    filter.catch(walletErrors.temporarilyUnavailable(), harness.host);

    expect(harness.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'TEMPORARY_UNAVAILABLE',
      message: 'Wallet service is temporarily unavailable',
    });
  });

  it('redacts internal details from an unknown error', () => {
    const harness = responseHarness();
    const error = new Error('secret unexpected detail');
    filter.catch(error, harness.host);

    expect(harness.status).toHaveBeenCalledWith(500);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    });
  });
});
