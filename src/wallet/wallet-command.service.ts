import { Injectable } from '@nestjs/common';
import type { Decimal } from 'decimal.js';
import { createRequestIdentity } from './idempotency';
import { IdempotentWalletCommandExecutor } from './idempotent-wallet-command.executor';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import {
  WalletCommandRepository,
  type WalletTransactionRepository,
} from './ports/wallet-command.repository';
import { walletErrors } from './wallet.errors';
import { formatMoney, MoneyAmount } from './wallet.money';
import type {
  AmountCommand,
  BetCommand,
  DepositCommand,
  LockedWalletTransaction,
  PlayerWalletLookup,
  RollbackCommand,
  WalletAccount,
  WalletCommandExecution,
  WalletCommandResult,
  WalletLedgerEntry,
  WinCommand,
  WithdrawalCommand,
} from './wallet.types';

@Injectable()
export class WalletCommandService {
  constructor(
    private readonly repository: WalletCommandRepository,
    private readonly commandExecutor: IdempotentWalletCommandExecutor,
    private readonly balanceCache: WalletBalanceCache,
  ) {}

  deposit(command: DepositCommand): Promise<WalletCommandExecution> {
    return this.executeAmountCommand(command);
  }

  withdraw(command: WithdrawalCommand): Promise<WalletCommandExecution> {
    return this.executeAmountCommand(command);
  }

  bet(command: BetCommand): Promise<WalletCommandExecution> {
    return this.executeAmountCommand(command);
  }

  win(command: WinCommand): Promise<WalletCommandExecution> {
    return this.executeAmountCommand(command);
  }

  async rollback(command: RollbackCommand): Promise<WalletCommandExecution> {
    const currency = await this.repository.findTransactionCurrency(command.transactionId);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: currency ?? 'UNKNOWN',
      detail: command.transactionId,
    });
    const execution = await this.commandExecutor.execute(
      command.idempotencyKey,
      requestIdentity,
      (transaction) => this.reverseTransaction(transaction, command),
    );
    if (currency) await this.balanceCache.invalidate(command.playerId, currency);
    return execution;
  }

  private async executeAmountCommand(command: AmountCommand): Promise<WalletCommandExecution> {
    const amount = MoneyAmount.from(command.amount);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: command.currency,
      amount,
      detail: referenceDetail(command),
    });
    const execution = await this.commandExecutor.execute(
      command.idempotencyKey,
      requestIdentity,
      async (transaction) => {
        const lookup = await transaction.findPlayerWallet(command.playerId, command.currency);
        return this.applyToWallet(transaction, requireWallet(lookup), command, amount);
      },
    );
    await this.balanceCache.invalidate(command.playerId, command.currency);
    return execution;
  }

  private applyToWallet(
    transaction: WalletTransactionRepository,
    wallet: WalletAccount,
    command: AmountCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    switch (command.operation) {
      case 'DEPOSIT':
        return this.creditWallet(transaction, wallet, command, amount);
      case 'WITHDRAWAL':
      case 'BET':
        return this.debitWallet(transaction, wallet, command, amount);
      case 'WIN':
        return this.settleWin(transaction, wallet, command, amount);
    }
  }

  private async creditWallet(
    transaction: WalletTransactionRepository,
    wallet: WalletAccount,
    command: DepositCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    const balance = await transaction.creditBalance(wallet.id, amount);
    const ledgerEntry = await transaction.appendTransaction({
      walletId: wallet.id,
      type: 'DEPOSIT',
      amount,
      idempotencyKey: command.idempotencyKey,
    });
    return createCommandResult(ledgerEntry, balance);
  }

  private async debitWallet(
    transaction: WalletTransactionRepository,
    wallet: WalletAccount,
    command: WithdrawalCommand | BetCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    const balance = await transaction.debitBalanceIfSufficient(wallet.id, amount);
    if (!balance) throw insufficientFundsFor(command);
    const ledgerEntry = await transaction.appendTransaction({
      walletId: wallet.id,
      type: command.operation,
      amount,
      idempotencyKey: command.idempotencyKey,
      ...(command.operation === 'BET' ? { gameId: command.gameId } : {}),
    });
    return createCommandResult(ledgerEntry, balance);
  }

  private async settleWin(
    transaction: WalletTransactionRepository,
    wallet: WalletAccount,
    command: WinCommand,
    amount: MoneyAmount,
  ): Promise<WalletCommandResult> {
    const bet = await transaction.lockTransaction(command.betTransactionId);
    if (!isSettleableBet(bet, wallet)) throw walletErrors.betNotFound();
    const references = await transaction.findCompletedReferenceTypes(bet.id);
    if (references.has('WIN')) throw walletErrors.betAlreadySettled();
    if (references.has('ROLLBACK')) throw walletErrors.betVoidedByRollback();
    const balance = await transaction.creditBalance(wallet.id, amount);
    const ledgerEntry = await transaction.appendTransaction({
      walletId: wallet.id,
      type: 'WIN',
      amount,
      idempotencyKey: command.idempotencyKey,
      referenceId: command.betTransactionId,
    });
    return createCommandResult(ledgerEntry, balance);
  }

  private async reverseTransaction(
    transaction: WalletTransactionRepository,
    command: RollbackCommand,
  ): Promise<WalletCommandResult> {
    const original = await transaction.lockReversibleTransaction(command.transactionId);
    if (original?.playerId !== command.playerId) throw walletErrors.transactionNotFound();
    if (original.type === 'ROLLBACK' || original.status !== 'COMPLETED') {
      throw walletErrors.transactionNotReversible();
    }
    const references = await transaction.findCompletedReferenceTypes(original.id);
    if (references.has('ROLLBACK')) throw walletErrors.alreadyRolledBack();
    if (original.type === 'BET' && references.has('WIN')) {
      throw walletErrors.transactionNotReversible();
    }
    const amount = MoneyAmount.fromDecimal(original.amount);
    const balance = await reverseBalanceEffect(transaction, original, amount);
    if (!balance) throw walletErrors.insufficientBalance();
    const ledgerEntry = await transaction.appendTransaction({
      walletId: original.walletId,
      type: 'ROLLBACK',
      amount,
      referenceId: original.id,
      idempotencyKey: command.idempotencyKey,
    });
    return createCommandResult(ledgerEntry, balance);
  }
}

function requireWallet(lookup: PlayerWalletLookup): WalletAccount {
  if (!lookup.playerFound) throw walletErrors.playerNotFound();
  if (!lookup.wallet) throw walletErrors.walletNotFound();
  return lookup.wallet;
}

function referenceDetail(command: AmountCommand): string | undefined {
  if (command.operation === 'BET') return command.gameId;
  if (command.operation === 'WIN') return command.betTransactionId;
  return undefined;
}

function insufficientFundsFor(command: WithdrawalCommand | BetCommand) {
  return command.operation === 'WITHDRAWAL'
    ? walletErrors.insufficientWithdrawal()
    : walletErrors.insufficientBalance();
}

function reverseBalanceEffect(
  transaction: WalletTransactionRepository,
  original: LockedWalletTransaction,
  amount: MoneyAmount,
): Promise<Decimal | null> {
  if (original.type === 'WITHDRAWAL' || original.type === 'BET') {
    return transaction.creditBalance(original.walletId, amount);
  }
  return transaction.debitBalanceIfSufficient(original.walletId, amount);
}

function isSettleableBet(
  bet: LockedWalletTransaction | null,
  wallet: WalletAccount,
): bet is LockedWalletTransaction {
  return Boolean(bet?.type === 'BET' && bet.status === 'COMPLETED' && bet.walletId === wallet.id);
}

function createCommandResult(
  ledgerEntry: WalletLedgerEntry,
  balance: Decimal,
): WalletCommandResult {
  return {
    transaction: {
      id: ledgerEntry.id,
      type: ledgerEntry.type,
      amount: formatMoney(ledgerEntry.amount),
      status: ledgerEntry.status,
      ...(ledgerEntry.referenceId ? { referenceId: ledgerEntry.referenceId } : {}),
    },
    balance: formatMoney(balance),
  };
}
