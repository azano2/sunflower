import { HttpStatus, Injectable } from '@nestjs/common';
import { walletErrors, type WalletErrorCode } from './wallet.errors';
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
const FIXED_MONEY = /^(?:0|[1-9]\d{0,15})\.\d{2}$/;
const TRANSACTION_TYPES = new Set(['DEPOSIT', 'WITHDRAWAL', 'BET', 'WIN', 'ROLLBACK']);
const TRANSACTION_STATUSES = new Set(['COMPLETED', 'ROLLED_BACK']);

@Injectable()
export class WalletHttpResponseMapper {
  toHttpResponse(result: WalletRequestResult): WalletHttpResponse {
    if (result.kind === 'success') {
      return { status: HttpStatus.OK, body: result.body };
    }
    return this.presentError(result.error);
  }

  toCommandResult(status: number, body: unknown): WalletCommandResult {
    if (status === Number(HttpStatus.OK) && this.isWalletTransactionResponse(body)) {
      return { kind: 'success', body };
    }
    if (this.isWalletErrorBody(body) && this.isWalletErrorCode(body.error)) {
      const code = body.error;
      if (Number(HTTP_STATUS_BY_ERROR[code]) === status) {
        return { kind: 'failure', error: { code, message: body.message } };
      }
    }
    throw walletErrors.temporarilyUnavailable();
  }

  private presentError(error: WalletFailureDetails): WalletHttpResponse {
    const status = HTTP_STATUS_BY_ERROR[error.code];
    const headers =
      error.retryAfterSeconds !== undefined
        ? { 'Retry-After': String(error.retryAfterSeconds) }
        : undefined;
    return {
      status,
      body: { error: error.code, message: error.message },
      ...(headers ? { headers } : {}),
    };
  }

  private isWalletTransactionResponse(value: unknown): value is WalletTransactionResponse {
    if (!this.isRecord(value) || !this.isRecord(value.transaction)) return false;
    const transaction = value.transaction;
    return (
      typeof value.balance === 'string' &&
      FIXED_MONEY.test(value.balance) &&
      typeof transaction.id === 'string' &&
      transaction.id.length > 0 &&
      typeof transaction.type === 'string' &&
      TRANSACTION_TYPES.has(transaction.type) &&
      typeof transaction.amount === 'string' &&
      FIXED_MONEY.test(transaction.amount) &&
      typeof transaction.status === 'string' &&
      TRANSACTION_STATUSES.has(transaction.status) &&
      (transaction.referenceId === undefined ||
        transaction.referenceId === null ||
        typeof transaction.referenceId === 'string')
    );
  }

  private isWalletErrorBody(value: unknown): value is WalletErrorBody {
    return (
      this.isRecord(value) && typeof value.error === 'string' && typeof value.message === 'string'
    );
  }

  private isWalletErrorCode(value: string): value is WalletErrorCode {
    return Object.hasOwn(HTTP_STATUS_BY_ERROR, value);
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }
}
