import { HttpStatus, Injectable } from '@nestjs/common';
import type { WalletErrorCode, WalletErrorDetails } from './wallet.errors';
import type { WalletResponseBody, WalletSuccessBody } from './wallet.types';

const HTTP_STATUS_BY_ERROR: Record<WalletErrorCode, HttpStatus> = {
  INSUFFICIENT_BALANCE: HttpStatus.BAD_REQUEST,
  BET_NOT_FOUND: HttpStatus.NOT_FOUND,
  BET_ALREADY_SETTLED: HttpStatus.BAD_REQUEST,
  TRANSACTION_NOT_FOUND: HttpStatus.NOT_FOUND,
  TRANSACTION_NOT_REVERSIBLE: HttpStatus.BAD_REQUEST,
  ALREADY_ROLLED_BACK: HttpStatus.BAD_REQUEST,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  PLAYER_NOT_FOUND: HttpStatus.NOT_FOUND,
  WALLET_NOT_FOUND: HttpStatus.NOT_FOUND,
  IDEMPOTENCY_KEY_CONFLICT: HttpStatus.CONFLICT,
  TEMPORARY_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
};

export interface WalletHttpResponse {
  status: number;
  body: WalletResponseBody;
  headers?: Record<string, string>;
}

@Injectable()
export class WalletHttpResponseMapper {
  presentSuccess(body: WalletSuccessBody): WalletHttpResponse {
    return { status: HttpStatus.OK, body };
  }

  presentError(error: WalletErrorDetails): WalletHttpResponse {
    const headers =
      error.retryAfterSeconds !== undefined
        ? { 'Retry-After': String(error.retryAfterSeconds) }
        : undefined;
    return {
      status: HTTP_STATUS_BY_ERROR[error.code],
      body: { error: error.code, message: error.message },
      ...(headers ? { headers } : {}),
    };
  }

  isWalletErrorCode(value: string): value is WalletErrorCode {
    return Object.hasOwn(HTTP_STATUS_BY_ERROR, value);
  }
}
