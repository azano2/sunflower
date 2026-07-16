import { HttpStatus, Injectable } from '@nestjs/common';
import { IdempotencyRecord, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WalletDomainError, walletErrors } from './wallet.errors';
import { WalletOperationLogger, WalletResultResolution } from './wallet-operation.logger';
import type { RequestIdentity, WalletErrorBody, WalletTransactionResponse } from './wallet.types';
import { positiveIntegerFromEnvironment } from '../common/configuration/positive-integer-configuration';
import type { WalletClient } from './wallet.queries';
import { WalletHttpResponse, WalletHttpResponseMapper } from './wallet-http-response.mapper';

export type WalletCommandHandler = (client: WalletClient) => Promise<WalletTransactionResponse>;

/**
 * A committed command outcome. Rejections are values here — and only here — because the processor
 * must durably store and log one before deciding to raise it. Every other layer uses `throw`.
 */
type CommandOutcome =
  | { kind: 'success'; body: WalletTransactionResponse }
  | { kind: 'rejection'; error: WalletDomainError };

@Injectable()
export class WalletCommandProcessor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly operationLogger: WalletOperationLogger,
    private readonly httpResponseMapper: WalletHttpResponseMapper,
  ) {}

  async execute(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
  ): Promise<WalletTransactionResponse> {
    const outcome = await this.resolveOutcome(idempotencyKey, requestIdentity, handler);
    if (outcome.kind === 'rejection') throw outcome.error;
    return outcome.body;
  }

  private async resolveOutcome(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
  ): Promise<CommandOutcome> {
    const startedAt = Date.now();
    try {
      const stored = await this.findStoredOutcome(idempotencyKey, requestIdentity);
      if (stored) return this.record(requestIdentity, stored, 'replayed', startedAt);
      const outcome = await this.runCommand(idempotencyKey, requestIdentity, handler);
      return this.record(requestIdentity, outcome, 'executed', startedAt);
    } catch (error) {
      if (this.isUniqueClaimConflict(error)) {
        return this.replayCommittedOutcome(idempotencyKey, requestIdentity, startedAt, 'replayed');
      }
      if (this.isAmbiguousTransactionFailure(error)) {
        return this.replayCommittedOutcome(idempotencyKey, requestIdentity, startedAt, 'recovered');
      }
      this.recordFailure(requestIdentity, error, this.failureResolution(error), startedAt);
      throw error;
    }
  }

  /**
   * Reached once a competing request owns the key. PostgreSQL blocks a duplicate primary key INSERT
   * until the holding transaction ends, so a P2002 already implies the winner's record is committed
   * and visible. An ambiguous failure carries no such guarantee, hence the missing-record 503.
   */
  private async replayCommittedOutcome(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    startedAt: number,
    resolution: WalletResultResolution,
  ): Promise<CommandOutcome> {
    try {
      const stored = await this.findStoredOutcome(idempotencyKey, requestIdentity);
      if (!stored) throw walletErrors.temporarilyUnavailable();
      return this.record(requestIdentity, stored, resolution, startedAt);
    } catch (error) {
      this.recordFailure(requestIdentity, error, this.failureResolution(error), startedAt);
      throw error;
    }
  }

  private async runCommand(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
  ): Promise<CommandOutcome> {
    return this.prisma.$transaction(
      async (transaction) => {
        await this.configureLockTimeout(transaction);
        await this.claim(transaction, idempotencyKey, requestIdentity);
        const outcome = await this.runHandler(transaction, handler);
        await this.complete(transaction, idempotencyKey, outcome);
        return outcome;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: positiveIntegerFromEnvironment('WALLET_TRANSACTION_MAX_WAIT_MS', 2_000),
        timeout: positiveIntegerFromEnvironment('WALLET_TRANSACTION_TIMEOUT_MS', 5_000),
      },
    );
  }

  private async runHandler(
    transaction: Prisma.TransactionClient,
    handler: WalletCommandHandler,
  ): Promise<CommandOutcome> {
    try {
      const body = await handler(transaction);
      return { kind: 'success', body };
    } catch (error) {
      if (!(error instanceof WalletDomainError) || this.abortsTransaction(error)) throw error;
      return { kind: 'rejection', error };
    }
  }

  /**
   * A domain error translated from a database constraint carries the driver error as its cause, and
   * that statement has already aborted its PostgreSQL transaction — every later statement returns
   * 25P02. Such a rejection cannot be stored by the transaction that raised it, so it must escape
   * and be re-stored in a fresh one (WalletCommandService.storeRejectionInNewTransaction).
   */
  private abortsTransaction(error: WalletDomainError): boolean {
    return error.cause !== undefined;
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
    outcome: CommandOutcome,
  ): Promise<IdempotencyRecord> {
    const response = this.present(outcome);
    return transaction.idempotencyRecord.update({
      where: { key: idempotencyKey },
      data: {
        status: outcome.kind === 'success' ? 'COMPLETED' : 'REJECTED',
        httpStatus: response.status,
        responseBody: response.body as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
  }

  private async findStoredOutcome(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<CommandOutcome | null> {
    const record = await this.prisma.idempotencyRecord.findUnique({
      where: { key: idempotencyKey },
    });
    if (!record) return null;
    if (!this.matchesIdentity(record, requestIdentity)) throw walletErrors.idempotencyConflict();
    return this.decodeStoredOutcome(record);
  }

  /**
   * The stored body is this service's own committed response, so it is replayed as written. A record
   * without one can only exist mid-claim inside an uncommitted transaction, which no other session
   * can observe; treat the impossible case as transient rather than trusting a partial row.
   */
  private decodeStoredOutcome(record: IdempotencyRecord): CommandOutcome {
    if (record.httpStatus === null || record.responseBody === null) {
      throw walletErrors.temporarilyUnavailable();
    }
    if (record.httpStatus === Number(HttpStatus.OK)) {
      return { kind: 'success', body: record.responseBody as unknown as WalletTransactionResponse };
    }
    const body = record.responseBody as unknown as WalletErrorBody;
    if (!this.httpResponseMapper.isWalletErrorCode(body.error)) {
      throw walletErrors.temporarilyUnavailable();
    }
    return {
      kind: 'rejection',
      error: new WalletDomainError({ code: body.error, message: body.message }),
    };
  }

  private matchesIdentity(record: IdempotencyRecord, requestIdentity: RequestIdentity): boolean {
    return (
      record.operation === requestIdentity.operation &&
      record.playerId === requestIdentity.playerId &&
      record.currency === requestIdentity.currency &&
      record.requestHash === requestIdentity.requestHash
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

  private present(outcome: CommandOutcome): WalletHttpResponse {
    return outcome.kind === 'success'
      ? this.httpResponseMapper.presentSuccess(outcome.body)
      : this.httpResponseMapper.presentError(outcome.error.details);
  }

  private record(
    requestIdentity: RequestIdentity,
    outcome: CommandOutcome,
    resolution: WalletResultResolution,
    startedAt: number,
  ): CommandOutcome {
    const transactionId = outcome.kind === 'success' ? outcome.body.transaction.id : undefined;
    this.operationLogger.record({
      event: 'wallet_operation',
      operation: requestIdentity.operation,
      playerId: requestIdentity.playerId,
      httpStatus: this.present(outcome).status,
      resultCode: outcome.kind === 'success' ? 'COMPLETED' : outcome.error.details.code,
      durationMs: Date.now() - startedAt,
      ...(transactionId ? { transactionId } : {}),
      resolution,
    });
    return outcome;
  }

  private recordFailure(
    requestIdentity: RequestIdentity,
    error: unknown,
    resolution: WalletResultResolution,
    startedAt: number,
  ): void {
    const domainError = error instanceof WalletDomainError ? error : null;
    this.operationLogger.record({
      event: 'wallet_operation',
      operation: requestIdentity.operation,
      playerId: requestIdentity.playerId,
      httpStatus: domainError
        ? this.httpResponseMapper.presentError(domainError.details).status
        : 500,
      resultCode: domainError?.details.code ?? 'INTERNAL_ERROR',
      durationMs: Date.now() - startedAt,
      resolution,
    });
  }

  private failureResolution(error: unknown): WalletResultResolution {
    if (error instanceof WalletDomainError && error.details.code === 'IDEMPOTENCY_KEY_CONFLICT') {
      return 'conflict';
    }
    if (error instanceof WalletDomainError && error.details.code === 'TEMPORARY_UNAVAILABLE') {
      return 'retryable';
    }
    return 'failed';
  }
}
