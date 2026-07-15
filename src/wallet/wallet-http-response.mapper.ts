import { HttpStatus, Injectable } from '@nestjs/common';
import type { WalletErrorCode } from './wallet.errors';
import type {
  WalletErrorBody,
  WalletCommandResult,
  WalletRequestResult,
  WalletResponseBody,
  WalletTransactionResponse,
} from './wallet.types';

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

type WalletFailureDetails = Extract<WalletRequestResult, { kind: 'failure' }>['error'];

@Injectable()
export class WalletHttpResponseMapper {
  toHttpResponse(result: WalletRequestResult): WalletHttpResponse {
    if (result.kind === 'success') {
      return { status: HttpStatus.OK, body: result.body };
    }
    return this.presentError(result.error);
  }

  toCommandResult(status: number, body: WalletResponseBody): WalletCommandResult {
    if (status < Number(HttpStatus.BAD_REQUEST)) {
      return { kind: 'success', body: body as WalletTransactionResponse };
    }
    const error = body as WalletErrorBody;
    return {
      kind: 'failure',
      error: { code: error.error as WalletErrorCode, message: error.message },
    };
  }

  private presentError(error: WalletFailureDetails): WalletHttpResponse {
    const status = HTTP_STATUS_BY_ERROR[error.code];
    const headers = error.retryAfterSeconds
      ? { 'Retry-After': String(error.retryAfterSeconds) }
      : undefined;
    return {
      status,
      body: { error: error.code, message: error.message },
      ...(headers ? { headers } : {}),
    };
  }
}
