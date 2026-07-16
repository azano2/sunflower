import { Injectable } from '@nestjs/common';
import {
  AmbiguousWalletTransactionError,
  IdempotencyClaimConflictError,
  InvalidStoredWalletCommandError,
  WalletCommandRepository,
  type StoredWalletCommand,
  type WalletTransactionRepository,
} from './ports/wallet-command.repository';
import { ResolvedWalletDomainError, WalletDomainError, walletErrors } from './wallet.errors';
import type {
  RequestIdentity,
  StoredWalletCommandResult,
  WalletCommandExecution,
  WalletCommandResolution,
  WalletCommandResult,
} from './wallet.types';

export type WalletCommandHandler = (
  repository: WalletTransactionRepository,
) => Promise<WalletCommandResult>;

@Injectable()
export class IdempotentWalletCommandExecutor {
  constructor(private readonly repository: WalletCommandRepository) {}

  async execute(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
  ): Promise<WalletCommandExecution> {
    try {
      const stored = await this.findStoredResult(idempotencyKey, requestIdentity);
      if (stored) return this.resolve(stored, 'replayed');
      const executed = await this.executeAtomically(idempotencyKey, requestIdentity, handler);
      return this.resolve(executed, 'executed');
    } catch (error) {
      return this.recover(error, idempotencyKey, requestIdentity);
    }
  }

  private executeAtomically(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    handler: WalletCommandHandler,
  ): Promise<StoredWalletCommandResult> {
    return this.repository.executeAtomically(async (transaction) => {
      await transaction.claimIdempotencyKey(idempotencyKey, requestIdentity);
      const result = await this.captureResult(transaction, handler);
      await transaction.storeCommandResult(idempotencyKey, result);
      return result;
    });
  }

  private async captureResult(
    transaction: WalletTransactionRepository,
    handler: WalletCommandHandler,
  ): Promise<StoredWalletCommandResult> {
    try {
      return { kind: 'success', result: await handler(transaction) };
    } catch (error) {
      if (!(error instanceof WalletDomainError)) throw error;
      return { kind: 'rejection', error: error.details };
    }
  }

  private async recover(
    error: unknown,
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<WalletCommandExecution> {
    if (error instanceof ResolvedWalletDomainError) throw error;
    if (error instanceof IdempotencyClaimConflictError) {
      return this.replayCommittedResult(idempotencyKey, requestIdentity, 'replayed');
    }
    if (error instanceof AmbiguousWalletTransactionError) {
      return this.replayCommittedResult(idempotencyKey, requestIdentity, 'recovered');
    }
    if (error instanceof InvalidStoredWalletCommandError) {
      throw new ResolvedWalletDomainError(walletErrors.temporarilyUnavailable(), 'retryable');
    }
    if (error instanceof WalletDomainError) throw this.resolveDomainError(error);
    throw error;
  }

  private async replayCommittedResult(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
    resolution: 'replayed' | 'recovered',
  ): Promise<WalletCommandExecution> {
    try {
      const stored = await this.findStoredResult(idempotencyKey, requestIdentity);
      if (!stored) {
        throw new ResolvedWalletDomainError(walletErrors.temporarilyUnavailable(), 'retryable');
      }
      return this.resolve(stored, resolution);
    } catch (error) {
      if (error instanceof ResolvedWalletDomainError) throw error;
      if (error instanceof WalletDomainError) throw this.resolveDomainError(error);
      if (error instanceof InvalidStoredWalletCommandError) {
        throw new ResolvedWalletDomainError(walletErrors.temporarilyUnavailable(), 'retryable');
      }
      throw error;
    }
  }

  private async findStoredResult(
    idempotencyKey: string,
    requestIdentity: RequestIdentity,
  ): Promise<StoredWalletCommandResult | null> {
    const stored = await this.repository.findStoredCommand(idempotencyKey);
    if (!stored) return null;
    if (!matchesIdentity(stored, requestIdentity)) throw walletErrors.idempotencyConflict();
    return stored.result;
  }

  private resolve(
    outcome: StoredWalletCommandResult,
    resolution: 'executed' | 'replayed' | 'recovered',
  ): WalletCommandExecution {
    if (outcome.kind === 'success') return { result: outcome.result, resolution };
    throw new ResolvedWalletDomainError(new WalletDomainError(outcome.error), resolution);
  }

  private resolveDomainError(error: WalletDomainError): ResolvedWalletDomainError {
    const resolution: WalletCommandResolution =
      error.details.code === 'IDEMPOTENCY_KEY_CONFLICT' ? 'conflict' : 'retryable';
    return new ResolvedWalletDomainError(error, resolution);
  }
}

function matchesIdentity(stored: StoredWalletCommand, requestIdentity: RequestIdentity): boolean {
  return (
    stored.identity.operation === requestIdentity.operation &&
    stored.identity.playerId === requestIdentity.playerId &&
    stored.identity.currency === requestIdentity.currency &&
    stored.identity.requestHash === requestIdentity.requestHash
  );
}
