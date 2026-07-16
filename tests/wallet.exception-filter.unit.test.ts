import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { walletErrors } from '../src/wallet/wallet.errors';
import { WalletExceptionFilter } from '../src/wallet/wallet-exception.filter';
import { WalletHttpResponseMapper } from '../src/wallet/wallet-http-response.mapper';

const filter = new WalletExceptionFilter(new WalletHttpResponseMapper());

function responseHarness() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const setHeader = jest.fn();
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status, setHeader }) }),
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

  it('maps retryable Prisma failures to a stable temporary response', () => {
    const harness = responseHarness();
    const error = new Prisma.PrismaClientKnownRequestError('transaction conflict', {
      code: 'P2034',
      clientVersion: '6.19.2',
    });
    filter.catch(error, harness.host);

    expect(harness.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'TEMPORARY_UNAVAILABLE',
      message: 'Wallet service is temporarily unavailable',
    });
  });

  it.each([
    new Prisma.PrismaClientKnownRequestError('secret constraint detail', {
      code: 'P2004',
      clientVersion: '6.19.2',
    }),
    new Error('secret unexpected detail'),
  ])('redacts internal details from %p', (error) => {
    const harness = responseHarness();
    filter.catch(error, harness.host);

    expect(harness.status).toHaveBeenCalledWith(500);
    expect(harness.json).toHaveBeenCalledWith({
      error: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    });
  });
});
