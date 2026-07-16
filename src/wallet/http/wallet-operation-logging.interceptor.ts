import {
  CallHandler,
  ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { catchError, Observable, tap, throwError } from 'rxjs';
import { ResolvedWalletDomainError } from '../wallet.errors';
import type { WalletCommandResolution, WalletOperation } from '../wallet.types';
import { type WalletHttpResponse, WalletHttpResponseWriter } from './wallet-http-response.writer';
import { WALLET_OPERATION_METADATA } from './wallet-operation.decorator';

interface WalletHttpRequest {
  params: { id?: string };
}

interface WalletOperationLogRecord {
  event: 'wallet_operation';
  operation: WalletOperation;
  playerId: string;
  httpStatus: number;
  resultCode: string;
  durationMs: number;
  resolution: WalletCommandResolution;
  transactionId?: string;
}

@Injectable()
export class WalletOperationLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(WalletOperationLoggingInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly responseWriter: WalletHttpResponseWriter,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const operation = this.reflector.get<WalletOperation>(
      WALLET_OPERATION_METADATA,
      context.getHandler(),
    );
    if (!operation) return next.handle();
    const startedAt = Date.now();
    const request = context.switchToHttp().getRequest<WalletHttpRequest>();
    const response = context.switchToHttp().getResponse<WalletHttpResponse>();
    return next.handle().pipe(
      tap(() => this.logSuccess(operation, request, response, startedAt)),
      catchError((error: unknown) => {
        this.logError(operation, request, error, startedAt);
        return throwError(() => error);
      }),
    );
  }

  private logSuccess(
    operation: WalletOperation,
    request: WalletHttpRequest,
    response: WalletHttpResponse,
    startedAt: number,
  ): void {
    const metadata = response.locals.walletOperation;
    if (!metadata) return;
    this.writeLog({
      event: 'wallet_operation',
      operation,
      playerId: request.params.id ?? 'unknown',
      httpStatus: response.statusCode ?? HttpStatus.OK,
      resultCode: metadata.resultCode,
      durationMs: Date.now() - startedAt,
      resolution: metadata.resolution,
      ...(metadata.transactionId ? { transactionId: metadata.transactionId } : {}),
    });
  }

  private logError(
    operation: WalletOperation,
    request: WalletHttpRequest,
    error: unknown,
    startedAt: number,
  ): void {
    const description = this.responseWriter.describeError(error);
    const body = description.body as { error?: unknown };
    this.writeLog({
      event: 'wallet_operation',
      operation,
      playerId: request.params.id ?? 'unknown',
      httpStatus: description.status,
      resultCode: typeof body.error === 'string' ? body.error : 'INTERNAL_ERROR',
      durationMs: Date.now() - startedAt,
      resolution: error instanceof ResolvedWalletDomainError ? error.resolution : 'failed',
    });
  }

  private writeLog(record: WalletOperationLogRecord): void {
    if (record.httpStatus >= 500) {
      this.logger.error(record);
      return;
    }
    if (record.httpStatus >= 400) {
      this.logger.warn(record);
      return;
    }
    this.logger.log(record);
  }
}
