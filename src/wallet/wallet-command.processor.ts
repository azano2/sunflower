import { Injectable } from '@nestjs/common';
import { IdempotencyRecord, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WalletDomainError, walletErrors } from './wallet.errors';
import { WalletOperationLogger, WalletRetryClassification } from './wallet-operation.logger';
import type { RequestIdentity, WalletCommandResult, WalletResponseBody } from './wallet.types';
import { WalletRequestLimitContext, WalletRequestLimiter } from './ports/wallet-request-limiter';
import { positiveIntegerFromEnvironment } from '../common/configuration/positive-integer-configuration';
import { WalletRepository } from './ports/wallet-repository';
import { PrismaWalletRepository } from './infrastructure/prisma/prisma-wallet.repository';
import { WalletHttpResponseMapper } from './wallet-http-response.mapper';
import { walletFailure } from './wallet-operation-results';

export type WalletCommandHandler = (repository: WalletRepository) => Promise<WalletCommandResult>;
export type TransactionalCommandHandler = (
  transaction: Prisma.TransactionClient,
) => Promise<WalletCommandResult>;

@Injectable()
export class WalletCommandProcessor {
  private readonly walletRepository: PrismaWalletRepository;

  constructor(
    private readonly prisma: PrismaService,
    private readonly operationLogger: WalletOperationLogger,
    private readonly requestLimiter: WalletRequestLimiter,
    walletRepository?: PrismaWalletRepository,
    private readonly httpResponseMapper: WalletHttpResponseMapper = new WalletHttpResponseMapper(),
  ) {
    this.walletRepository = walletRepository ?? new PrismaWalletRepository(prisma);
  }

  async process(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
    rateLimitContext: WalletRequestLimitContext = { playerId: requestIdentity.playerId },
  ): Promise<WalletCommandResult> {
    return this.processWithContext(
      idempotencyKey,
      requestIdentity,
      handler,
      (transaction) => this.walletRepository.forTransaction(transaction),
      rateLimitContext,
    );
  }

  processWithTransaction(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: TransactionalCommandHandler,
    rateLimitContext: WalletRequestLimitContext = { playerId: requestIdentity.playerId },
  ): Promise<WalletCommandResult> {
    return this.processWithContext(
      idempotencyKey,
      requestIdentity,
      handler,
      (transaction) => transaction,
      rateLimitContext,
    );
  }

  private async processWithContext<TContext>(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: (context: TContext) => Promise<WalletCommandResult>,
    contextFactory: (transaction: Prisma.TransactionClient) => TContext,
    rateLimitContext: WalletRequestLimitContext,
  ): Promise<WalletCommandResult> {
    const startedAt = Date.now();
    try {
      const storedResult = await this.findStoredResult(idempotencyKey, requestIdentity);
      if (storedResult) {
        this.recordResult(requestIdentity, storedResult, 'replayed', startedAt);
        return storedResult;
      }
      await this.requestLimiter.assertAllowed(rateLimitContext);
      const result = await this.processNewCommand(
        idempotencyKey,
        requestIdentity,
        handler,
        contextFactory,
      );
      this.recordResult(requestIdentity, result, 'executed', startedAt);
      return result;
    } catch (error) {
      if (this.isUniqueClaimConflict(error)) {
        return this.resolveReplay(idempotencyKey, requestIdentity, startedAt);
      }
      if (this.isAmbiguousTransactionFailure(error)) {
        return this.resolveAmbiguousResult(idempotencyKey, requestIdentity, startedAt);
      }
      this.recordFailure(requestIdentity, error, this.failureClassification(error), startedAt);
      throw error;
    }
  }

  private async resolveReplay(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    startedAt: number,
  ): Promise<WalletCommandResult> {
    try {
      const result = await this.replay(idempotencyKey, requestIdentity);
      this.recordResult(requestIdentity, result, 'replayed', startedAt);
      return result;
    } catch (error) {
      this.recordFailure(requestIdentity, error, this.failureClassification(error), startedAt);
      throw error;
    }
  }

  private async resolveAmbiguousResult(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    startedAt: number,
  ): Promise<WalletCommandResult> {
    try {
      const result = await this.recoverAmbiguousResult(idempotencyKey, requestIdentity);
      this.recordResult(requestIdentity, result, 'recovered', startedAt);
      return result;
    } catch (error) {
      this.recordFailure(requestIdentity, error, this.failureClassification(error), startedAt);
      throw error;
    }
  }

  private processNewCommand<TContext>(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: (context: TContext) => Promise<WalletCommandResult>,
    contextFactory: (transaction: Prisma.TransactionClient) => TContext,
  ): Promise<WalletCommandResult> {
    return this.prisma.$transaction(
      async (transaction) => {
        await this.configureLockTimeout(transaction);
        await this.claim(transaction, idempotencyKey, requestIdentity);
        const result = await handler(contextFactory(transaction));
        await this.complete(transaction, idempotencyKey, result);
        return result;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: positiveIntegerFromEnvironment('WALLET_TRANSACTION_MAX_WAIT_MS', 2_000),
        timeout: positiveIntegerFromEnvironment('WALLET_TRANSACTION_TIMEOUT_MS', 5_000),
      },
    );
  }

  private async configureLockTimeout(transaction: Prisma.TransactionClient): Promise<void> {
    const milliseconds = positiveIntegerFromEnvironment('WALLET_LOCK_TIMEOUT_MS', 2_000);
    await transaction.$queryRaw`
      SELECT set_config('lock_timeout', ${`${milliseconds}ms`}, true)
    `;
  }

  private claim(
    transaction: Prisma.TransactionClient,
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<IdempotencyRecord> {
    return transaction.idempotencyRecord.create({
      data: { key: idempotencyKey, ...requestIdentity, status: 'PROCESSING' },
    });
  }

  private complete(
    transaction: Prisma.TransactionClient,
    idempotencyKey: string,
    result: WalletCommandResult,
  ): Promise<IdempotencyRecord> {
    const response = this.httpResponseMapper.toHttpResponse(result);
    return transaction.idempotencyRecord.update({
      where: { key: idempotencyKey },
      data: {
        status: result.kind === 'success' ? 'COMPLETED' : 'REJECTED',
        httpStatus: response.status,
        responseBody: response.body as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
  }

  private async replay(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<WalletCommandResult> {
    const record = await this.waitForStoredRecord(idempotencyKey);
    if (!record) throw walletErrors.temporarilyUnavailable();
    if (!this.matchesIdentity(record, requestIdentity)) throw walletErrors.idempotencyConflict();
    if (record.httpStatus === null || record.responseBody === null) {
      throw walletErrors.temporarilyUnavailable();
    }
    return this.httpResponseMapper.toCommandResult(
      record.httpStatus,
      record.responseBody as unknown as WalletResponseBody,
    );
  }

  private async recoverAmbiguousResult(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<WalletCommandResult> {
    let record: IdempotencyRecord | null;
    try {
      record = await this.waitForStoredRecord(idempotencyKey);
    } catch {
      throw walletErrors.temporarilyUnavailable();
    }
    if (record) return this.replay(idempotencyKey, requestIdentity);
    throw walletErrors.temporarilyUnavailable();
  }

  private matchesIdentity(record: IdempotencyRecord, requestIdentity: RequestIdentity): boolean {
    return (
      record.operation === requestIdentity.operation &&
      record.playerId === requestIdentity.playerId &&
      record.currency === requestIdentity.currency &&
      record.requestHash === requestIdentity.requestHash
    );
  }

  private async findStoredResult(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<WalletCommandResult | null> {
    const record = await this.prisma.idempotencyRecord.findUnique({
      where: { key: idempotencyKey },
    });
    if (!record) return null;
    if (!this.matchesIdentity(record, requestIdentity)) throw walletErrors.idempotencyConflict();
    if (record.httpStatus === null || record.responseBody === null) {
      throw walletErrors.temporarilyUnavailable();
    }
    return this.httpResponseMapper.toCommandResult(
      record.httpStatus,
      record.responseBody as unknown as WalletResponseBody,
    );
  }

  private isUniqueClaimConflict(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      return false;
    }
    const metadata = error.meta as { modelName?: unknown; target?: unknown } | undefined;
    const target = Array.isArray(metadata?.target) ? metadata.target.map(String) : [];
    return metadata?.modelName === 'IdempotencyRecord' || target.includes('key');
  }

  private isAmbiguousTransactionFailure(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (['P2028', 'P2034'].includes(error.code)) return true;
    if (error.code !== 'P2010') return false;
    const databaseCode = (error.meta as { code?: unknown } | undefined)?.code;
    return ['55P03', '40001', '40P01'].includes(String(databaseCode));
  }

  private recordResult(
    requestIdentity: RequestIdentity,
    result: WalletCommandResult,
    retryClassification: WalletRetryClassification,
    startedAt: number,
  ): void {
    const transactionId = this.transactionId(result);
    this.operationLogger.record({
      event: 'wallet_operation',
      operation: requestIdentity.operation,
      playerId: requestIdentity.playerId,
      httpStatus: this.httpResponseMapper.toHttpResponse(result).status,
      outcome: this.resultCode(result),
      durationMs: Date.now() - startedAt,
      ...(transactionId ? { transactionId } : {}),
      retryClassification,
    });
  }

  private recordFailure(
    requestIdentity: RequestIdentity,
    error: unknown,
    retryClassification: WalletRetryClassification,
    startedAt: number,
  ): void {
    const domainError = error instanceof WalletDomainError ? error : null;
    this.operationLogger.record({
      event: 'wallet_operation',
      operation: requestIdentity.operation,
      playerId: requestIdentity.playerId,
      httpStatus: domainError
        ? this.httpResponseMapper.toHttpResponse(walletFailure(domainError)).status
        : 500,
      outcome: domainError?.details.code ?? 'INTERNAL_ERROR',
      durationMs: Date.now() - startedAt,
      retryClassification,
    });
  }

  private failureClassification(error: unknown): WalletRetryClassification {
    if (error instanceof WalletDomainError && error.details.code === 'IDEMPOTENCY_KEY_CONFLICT') {
      return 'conflict';
    }
    if (error instanceof WalletDomainError && error.details.code === 'TEMPORARY_UNAVAILABLE') {
      return 'retryable';
    }
    return 'failed';
  }

  private resultCode(result: WalletCommandResult): string {
    if (result.kind === 'failure') return result.error.code;
    return 'COMPLETED';
  }

  private transactionId(result: WalletCommandResult): string | undefined {
    if (result.kind === 'failure') return undefined;
    return result.body.transaction.id;
  }

  private async waitForStoredRecord(idempotencyKey: string): Promise<IdempotencyRecord | null> {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const record = await this.prisma.idempotencyRecord.findUnique({
        where: { key: idempotencyKey },
      });
      if (record) return record;
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    return null;
  }
}
