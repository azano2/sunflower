import { Inject, Injectable } from '@nestjs/common';
import { MoneyAmount } from './wallet.money';
import { WalletDomainError, walletErrors } from './wallet.errors';
import type {
  BetCommand,
  DepositCommand,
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
import { WalletCommandCoordinator } from './wallet-command.coordinator';

@Injectable()
export class WalletCommandService {
  constructor(
    @Inject(WalletRepository) private readonly repository: WalletRepository,
    private readonly commandCoordinator: WalletCommandCoordinator,
  ) {}

  deposit(command: DepositCommand): Promise<WalletCommandResult> {
    return this.commandCoordinator.handle(command, (repository, wallet, amount) =>
      this.depositFunds(repository, wallet, command, amount),
    );
  }

  withdraw(command: WithdrawalCommand): Promise<WalletCommandResult> {
    return this.commandCoordinator.handle(command, (repository, wallet, amount) =>
      this.withdrawFunds(repository, wallet, command, amount),
    );
  }

  bet(command: BetCommand): Promise<WalletCommandResult> {
    return this.commandCoordinator.handle(command, (repository, wallet, amount) =>
      this.placeBet(repository, wallet, command, amount),
    );
  }

  win(command: WinCommand): Promise<WalletCommandResult> {
    return this.commandCoordinator.handle(
      command,
      (repository, wallet, amount) => this.settleWin(repository, wallet, command, amount),
      (error) =>
        this.isAlreadySettled(error) ? walletFailure(walletErrors.betAlreadySettled()) : undefined,
    );
  }

  async rollback(command: RollbackCommand): Promise<WalletCommandResult> {
    const currency = await this.repository.findTransactionCurrency(command.transactionId);
    return this.commandCoordinator.handleRollback(command, currency, (repository) =>
      this.compensate(repository, command),
    );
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
    if (!balance) return walletFailure(walletErrors.insufficientBalance());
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
}
