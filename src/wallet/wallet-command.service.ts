import { Inject, Injectable } from '@nestjs/common';
import { createRequestIdentity } from './idempotency';
import { WalletCommandProcessor } from './wallet-command.processor';
import { MoneyAmount } from './wallet.money';
import { WalletDomainError, walletErrors } from './wallet.errors';
import type {
  BetCommand,
  BalanceCommand,
  DepositCommand,
  RequestIdentity,
  RollbackCommand,
  WalletCommandResult,
  WinCommand,
  WithdrawalCommand,
} from './wallet.types';
import {
  WalletRepository,
  type LockedWalletTransaction,
  type WalletAccount,
} from './ports/wallet-repository';
import { walletFailure, walletTransactionSuccess } from './wallet-operation-results';
import type { WalletRequestLimitContext } from './ports/wallet-request-limiter';

type WalletResolution =
  { kind: 'found'; wallet: WalletAccount } | { kind: 'rejected'; result: WalletCommandResult };

type BalanceCommandHandler = (
  repository: WalletRepository,
  wallet: WalletAccount,
  amount: MoneyAmount,
) => Promise<WalletCommandResult>;

type CommandErrorRecovery = (error: unknown) => WalletCommandResult | undefined;

@Injectable()
export class WalletCommandService {
  constructor(
    @Inject(WalletRepository) private readonly repository: WalletRepository,
    private readonly commandProcessor: WalletCommandProcessor,
  ) {}

  deposit(command: DepositCommand): Promise<WalletCommandResult> {
    return this.handle(command, (repository, wallet, amount) =>
      this.depositFunds(repository, wallet, command, amount),
    );
  }

  withdraw(command: WithdrawalCommand): Promise<WalletCommandResult> {
    return this.handle(command, (repository, wallet, amount) =>
      this.withdrawFunds(repository, wallet, command, amount),
    );
  }

  bet(command: BetCommand): Promise<WalletCommandResult> {
    return this.handle(command, (repository, wallet, amount) =>
      this.placeBet(repository, wallet, command, amount),
    );
  }

  win(command: WinCommand): Promise<WalletCommandResult> {
    return this.handle(
      command,
      (repository, wallet, amount) => this.settleWin(repository, wallet, command, amount),
      (error) =>
        this.isAlreadySettled(error) ? walletFailure(walletErrors.betAlreadySettled()) : undefined,
    );
  }

  async rollback(command: RollbackCommand): Promise<WalletCommandResult> {
    const currency = await this.repository.findTransactionCurrency(command.transactionId);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: currency ?? 'UNKNOWN',
      detail: command.transactionId,
    });
    return this.translateIdempotencyConflict(() =>
      this.commandProcessor.process(
        command.idempotencyKey,
        requestIdentity,
        (repository) => this.compensate(repository, command),
        this.rateLimitContext(command),
      ),
    );
  }

  private async handle(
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
    try {
      return await this.translateIdempotencyConflict(() =>
        this.commandProcessor.process(
          command.idempotencyKey,
          requestIdentity,
          async (repository) => {
            const resolution = await this.resolveWallet(repository, command);
            if (resolution.kind === 'rejected') return resolution.result;
            return handler(repository, resolution.wallet, amount);
          },
          this.rateLimitContext(command),
        ),
      );
    } catch (error) {
      const recovered = recoverExecutionError?.(error);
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

  private requestFingerprintDetail(command: BalanceCommand): string | undefined {
    if (command.operation === 'BET') return command.gameId;
    if (command.operation === 'WIN') return command.betTransactionId;
    return undefined;
  }

  private rateLimitContext(command: BalanceCommand | RollbackCommand): WalletRequestLimitContext {
    return { playerId: command.playerId, clientIp: command.clientIp };
  }

  private async depositFunds(
    repository: WalletRepository,
    wallet: WalletAccount,
    command: DepositCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    const balance = await repository.creditBalance(wallet.id, amount);
    const transaction = await repository.appendTransaction({
      walletId: wallet.id,
      type: 'DEPOSIT',
      amount,
      idempotencyKey: command.idempotencyKey,
    });
    return walletTransactionSuccess(transaction, balance);
  }

  private withdrawFunds(
    repository: WalletRepository,
    wallet: WalletAccount,
    command: WithdrawalCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    return this.debitAndRecord(repository, wallet, command, amount, 'WITHDRAWAL');
  }

  private placeBet(
    repository: WalletRepository,
    wallet: WalletAccount,
    command: BetCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    return this.debitAndRecord(repository, wallet, command, amount, 'BET');
  }

  private async debitAndRecord(
    repository: WalletRepository,
    wallet: WalletAccount,
    command: WithdrawalCommand | BetCommand,
    amount: MoneyAmount,
    transactionType: 'WITHDRAWAL' | 'BET',
  ): Promise<WalletCommandResult> {
    const balance = await repository.debitBalanceIfSufficient(wallet.id, amount);
    if (!balance) {
      return walletFailure(
        transactionType === 'WITHDRAWAL'
          ? walletErrors.insufficientWithdrawal()
          : walletErrors.insufficientBalance(),
      );
    }
    const transaction = await repository.appendTransaction({
      walletId: wallet.id,
      type: transactionType,
      amount,
      idempotencyKey: command.idempotencyKey,
      ...('gameId' in command ? { gameId: command.gameId } : {}),
    });
    return walletTransactionSuccess(transaction, balance);
  }

  private async settleWin(
    repository: WalletRepository,
    wallet: WalletAccount,
    command: WinCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    const bet = await repository.lockTransaction(command.betTransactionId);
    if (!this.isValidBet(bet, wallet)) return walletFailure(walletErrors.betNotFound());
    if (await repository.hasCompletedWin(bet.id)) {
      return walletFailure(walletErrors.betAlreadySettled());
    }
    const balance = await repository.creditBalance(wallet.id, amount);
    const transaction = await repository.appendTransaction({
      walletId: wallet.id,
      type: 'WIN',
      amount,
      idempotencyKey: command.idempotencyKey,
      referenceId: command.betTransactionId,
    });
    return walletTransactionSuccess(transaction, balance);
  }

  private async compensate(
    repository: WalletRepository,
    command: RollbackCommand,
  ): Promise<WalletCommandResult> {
    const original = await repository.lockReversibleTransaction(command.transactionId);
    if (original?.playerId !== command.playerId) {
      return walletFailure(walletErrors.transactionNotFound());
    }
    if (original.type === 'ROLLBACK' || original.status !== 'COMPLETED') {
      return walletFailure(walletErrors.transactionNotReversible());
    }
    if (await repository.hasCompletedRollback(original.id)) {
      return walletFailure(walletErrors.alreadyRolledBack());
    }
    if (original.type === 'BET' && (await repository.hasCompletedWin(original.id))) {
      return walletFailure(walletErrors.transactionNotReversible());
    }

    const amount = MoneyAmount.fromDecimal(original.amount);
    const balance = await this.applyCompensation(
      repository,
      original.walletId,
      original.type,
      amount,
    );
    if (!balance) return walletFailure(walletErrors.insufficientBalance());
    const transaction = await repository.appendTransaction({
      walletId: original.walletId,
      type: 'ROLLBACK',
      amount,
      referenceId: original.id,
      idempotencyKey: command.idempotencyKey,
    });
    return walletTransactionSuccess(transaction, balance);
  }

  private applyCompensation(
    repository: WalletRepository,
    walletId: string,
    originalType: LockedWalletTransaction['type'],
    amount: MoneyAmount,
  ): ReturnType<WalletRepository['debitBalanceIfSufficient']> {
    if (originalType === 'WITHDRAWAL' || originalType === 'BET') {
      return repository.creditBalance(walletId, amount);
    }
    return repository.debitBalanceIfSufficient(walletId, amount);
  }

  private isValidBet(
    bet: LockedWalletTransaction | null,
    wallet: WalletAccount,
  ): bet is LockedWalletTransaction {
    return Boolean(bet?.type === 'BET' && bet.status === 'COMPLETED' && bet.walletId === wallet.id);
  }

  private isAlreadySettled(error: unknown): boolean {
    return error instanceof WalletDomainError && error.details.code === 'BET_ALREADY_SETTLED';
  }

  private isIdempotencyConflict(error: unknown): error is WalletDomainError {
    return error instanceof WalletDomainError && error.details.code === 'IDEMPOTENCY_KEY_CONFLICT';
  }
}
