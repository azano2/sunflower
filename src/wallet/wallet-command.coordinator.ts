import { Injectable } from '@nestjs/common';
import { createRequestIdentity } from './idempotency';
import { WalletCommandProcessor } from './wallet-command.processor';
import { MoneyAmount } from './wallet.money';
import { WalletDomainError, walletErrors } from './wallet.errors';
import type {
  BalanceCommand,
  RequestIdentity,
  RollbackCommand,
  WalletCommandResult,
} from './wallet.types';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import type { WalletRequestLimitContext } from './ports/wallet-request-limiter';
import { WalletRepository, type WalletAccount } from './ports/wallet-repository';
import { walletFailure } from './wallet-operation-results';

type WalletResolution =
  { kind: 'found'; wallet: WalletAccount } | { kind: 'rejected'; result: WalletCommandResult };

export type BalanceCommandHandler = (
  repository: WalletRepository,
  wallet: WalletAccount,
  amount: MoneyAmount,
) => Promise<WalletCommandResult>;

export type CommandErrorRecovery = (error: unknown) => WalletCommandResult | undefined;

export type RollbackCommandHandler = (repository: WalletRepository) => Promise<WalletCommandResult>;

@Injectable()
export class WalletCommandCoordinator {
  constructor(
    private readonly commandProcessor: WalletCommandProcessor,
    private readonly balanceCache: WalletBalanceCache,
  ) {}

  async handle(
    command: BalanceCommand,
    handler: BalanceCommandHandler,
    recoverExecutionError?: CommandErrorRecovery,
  ): Promise<WalletCommandResult> {
    const amount = MoneyAmount.from(command.amount);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: command.currency,
      amount,
      detail: this.requestFingerprintDetail(command),
    });
    const result = await this.handleBalanceCommand(
      command,
      requestIdentity,
      (repository, wallet) => handler(repository, wallet, amount),
      recoverExecutionError,
    );
    await this.invalidateBalanceAfterSuccess(result, command.playerId, command.currency);
    return result;
  }

  async handleRollback(
    command: RollbackCommand,
    currency: string | null,
    handler: RollbackCommandHandler,
  ): Promise<WalletCommandResult> {
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: currency ?? 'UNKNOWN',
      detail: command.transactionId,
    });
    const result = await this.translateIdempotencyConflict(() =>
      this.commandProcessor.process(
        command.idempotencyKey,
        requestIdentity,
        handler,
        this.rateLimitContext(command),
      ),
    );
    await this.invalidateBalanceAfterSuccess(result, command.playerId, currency ?? undefined);
    return result;
  }

  private async handleBalanceCommand(
    command: BalanceCommand,
    requestIdentity: RequestIdentity,
    handler: (repository: WalletRepository, wallet: WalletAccount) => Promise<WalletCommandResult>,
    recover?: CommandErrorRecovery,
  ): Promise<WalletCommandResult> {
    try {
      return await this.translateIdempotencyConflict(() =>
        this.commandProcessor.process(
          command.idempotencyKey,
          requestIdentity,
          async (repository) => {
            const resolution = await this.resolveWallet(repository, command);
            if (resolution.kind === 'rejected') return resolution.result;
            return handler(repository, resolution.wallet);
          },
          this.rateLimitContext(command),
        ),
      );
    } catch (error) {
      const recovered = recover?.(error);
      if (!recovered) throw error;
      return this.storeRecoveredResult(command, requestIdentity, recovered);
    }
  }

  private storeRecoveredResult(
    command: BalanceCommand,
    requestIdentity: RequestIdentity,
    recovered: WalletCommandResult,
  ): Promise<WalletCommandResult> {
    return this.translateIdempotencyConflict(() =>
      this.commandProcessor.process(
        command.idempotencyKey,
        requestIdentity,
        () => Promise.resolve(recovered),
        this.rateLimitContext(command),
      ),
    );
  }

  private async translateIdempotencyConflict(
    processCommand: () => Promise<WalletCommandResult>,
  ): Promise<WalletCommandResult> {
    try {
      return await processCommand();
    } catch (error) {
      if (!this.isIdempotencyConflict(error)) throw error;
      return walletFailure(error);
    }
  }

  private async resolveWallet(
    repository: WalletRepository,
    command: BalanceCommand,
  ): Promise<WalletResolution> {
    if (!(await repository.playerExists(command.playerId))) {
      return { kind: 'rejected', result: walletFailure(walletErrors.playerNotFound()) };
    }
    const wallet = await repository.findWallet(command.playerId, command.currency);
    if (!wallet) {
      return { kind: 'rejected', result: walletFailure(walletErrors.walletNotFound()) };
    }
    return { kind: 'found', wallet };
  }

  private requestFingerprintDetail(command: BalanceCommand): string | undefined {
    if (command.operation === 'BET') return command.gameId;
    if (command.operation === 'WIN') return command.betTransactionId;
    return undefined;
  }

  private rateLimitContext(command: BalanceCommand | RollbackCommand): WalletRequestLimitContext {
    return { playerId: command.playerId, clientIp: command.clientIp };
  }

  private async invalidateBalanceAfterSuccess(
    result: WalletCommandResult,
    playerId: string,
    currency: string | undefined,
  ): Promise<void> {
    if (result.kind === 'failure' || !currency) return;
    await this.balanceCache.invalidate({ playerId, currency });
  }

  private isIdempotencyConflict(error: unknown): error is WalletDomainError {
    return error instanceof WalletDomainError && error.details.code === 'IDEMPOTENCY_KEY_CONFLICT';
  }
}
