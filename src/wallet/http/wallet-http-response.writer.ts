import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { WalletDomainError } from '../wallet.errors';
import type {
  WalletCommandExecution,
  WalletCommandResolution,
  WalletBalanceResult,
  WalletCommandResult,
  WalletHistoryResult,
} from '../wallet.types';

export interface WalletErrorBody {
  error: string;
  message: string;
}

export type WalletHttpSuccessBody = WalletCommandResult | WalletHistoryResult | WalletBalanceResult;
export type WalletHttpBody = WalletHttpSuccessBody | WalletErrorBody;

const HTTP_STATUS_BY_ERROR = {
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
} as const;

export interface WalletOperationHttpMetadata {
  resolution: WalletCommandResolution;
  resultCode: string;
  transactionId?: string;
}

export interface WalletHttpResponse {
  statusCode?: number;
  locals: { walletOperation?: WalletOperationHttpMetadata };
  status(code: number): { json(body: WalletHttpBody): void };
  setHeader(name: string, value: string): void;
}

export interface WalletHttpResponseDescription {
  status: number;
  body: WalletHttpBody;
  headers?: Record<string, string>;
}

@Injectable()
export class WalletHttpResponseWriter {
  writeCommand(response: WalletHttpResponse, execution: WalletCommandExecution): void {
    response.locals.walletOperation = {
      resolution: execution.resolution,
      resultCode: 'COMPLETED',
      transactionId: execution.result.transaction.id,
    };
    this.write(response, { status: HttpStatus.OK, body: execution.result });
  }

  writeSuccess(response: WalletHttpResponse, result: WalletHttpSuccessBody): void {
    this.write(response, { status: HttpStatus.OK, body: result });
  }

  writeError(response: WalletHttpResponse, error: unknown): void {
    this.write(response, this.describeError(error));
  }

  describeError(error: unknown): WalletHttpResponseDescription {
    if (error instanceof WalletDomainError) return describeDomainError(error);
    if (error instanceof HttpException) return describeHttpException(error);
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { error: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    };
  }

  private write(response: WalletHttpResponse, description: WalletHttpResponseDescription): void {
    for (const [name, value] of Object.entries(description.headers ?? {})) {
      response.setHeader(name, value);
    }
    response.status(description.status).json(description.body);
  }
}

function describeDomainError(error: WalletDomainError): WalletHttpResponseDescription {
  const headers =
    error.details.retryAfterSeconds === undefined
      ? undefined
      : { 'Retry-After': String(error.details.retryAfterSeconds) };
  return {
    status: HTTP_STATUS_BY_ERROR[error.details.code],
    body: { error: error.details.code, message: error.details.message },
    ...(headers ? { headers } : {}),
  };
}

function describeHttpException(error: HttpException): WalletHttpResponseDescription {
  const status = error.getStatus();
  const response = error.getResponse();
  if (isErrorEnvelope(response) && !Object.hasOwn(response, 'statusCode')) {
    return { status, body: { error: response.error, message: response.message } };
  }
  return {
    status,
    body: {
      error: status === Number(HttpStatus.BAD_REQUEST) ? 'VALIDATION_ERROR' : 'HTTP_ERROR',
      message: httpExceptionMessage(response, error),
    },
  };
}

function httpExceptionMessage(response: string | object, error: HttpException): string {
  if (typeof response === 'string') return response;
  const message = (response as { message?: unknown }).message;
  if (typeof message === 'string') return message;
  if (Array.isArray(message) && typeof message[0] === 'string') return message[0];
  return error.message;
}

function isErrorEnvelope(value: unknown): value is { error: string; message: string } {
  if (!value || typeof value !== 'object') return false;
  if (!Object.hasOwn(value, 'error') || !Object.hasOwn(value, 'message')) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.error === 'string' && typeof candidate.message === 'string';
}
