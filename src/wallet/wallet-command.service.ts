import { Injectable } from '@nestjs/common';
import type { Decimal } from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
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
  WalletTransactionResponse,
  WinCommand,
  WithdrawalCommand,
} from './wallet.types';
import {
  appendTransaction,
  creditBalance,
  debitBalanceIfSufficient,
  findTransactionCurrency,
  findWallet,
  hasCompletedRollback,
  hasCompletedWin,
  lockReversibleTransaction,
  lockTransaction,
  playerExists,
  type LockedWalletTransaction,
  type WalletAccount,
  type WalletClient,
} from './wallet.queries';
import { presentTransaction } from './wallet-operation-results';

type BalanceCommandHandler = (
  client: WalletClient,
  wallet: WalletAccount,
  amount: MoneyAmount,
) => Promise<WalletTransactionResponse>;

@Injectable()
export class WalletCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly commandProcessor: WalletCommandProcessor,
  ) {}

  deposit(command: DepositCommand): Promise<WalletTransactionResponse> {
    return this.handle(command, (client, wallet, amount) =>
      this.depositFunds(client, wallet, command, amount),
    );
  }

  withdraw(command: WithdrawalCommand): Promise<WalletTransactionResponse> {
    return this.handle(command, (client, wallet, amount) =>
      this.debitAndRecord(client, wallet, command, amount, 'WITHDRAWAL'),
    );
  }

  bet(command: BetCommand): Promise<WalletTransactionResponse> {
    return this.handle(command, (client, wallet, amount) =>
      this.debitAndRecord(client, wallet, command, amount, 'BET'),
    );
  }

  win(command: WinCommand): Promise<WalletTransactionResponse> {
    return this.handle(command, (client, wallet, amount) =>
      this.settleWin(client, wallet, command, amount),
    );
  }

  async rollback(command: RollbackCommand): Promise<WalletTransactionResponse> {
    const currency = await findTransactionCurrency(this.prisma, command.transactionId);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: currency ?? 'UNKNOWN',
      detail: command.transactionId,
    });
    return this.commandProcessor.execute(command.idempotencyKey, requestIdentity, (client) =>
      this.compensate(client, command),
    );
  }

  private async handle(
    command: BalanceCommand,
    handler: BalanceCommandHandler,
  ): Promise<WalletTransactionResponse> {
    const amount = MoneyAmount.from(command.amount);
    const requestIdentity = createRequestIdentity({
      operation: command.operation,
      playerId: command.playerId,
      currency: command.currency,
      amount,
      detail: this.requestFingerprintDetail(command),
    });
    try {
      return await this.commandProcessor.execute(
        command.idempotencyKey,
        requestIdentity,
        async (client) => {
          const wallet = await this.requireWallet(client, command);
          return handler(client, wallet, amount);
        },
      );
    } catch (error) {
      if (!this.rejectedByConstraint(error)) throw error;
      return this.storeRejectionInNewTransaction(command, requestIdentity, error);
    }
  }

  /**
   * The database rejected this command, so the statement that raised it also aborted its
   * transaction and no claim survived. Re-run the key with a handler that only restates the
   * rejection, so it becomes the key's durable outcome and the caller's retry replays it.
   */
  private storeRejectionInNewTransaction(
    command: BalanceCommand,
    requestIdentity: RequestIdentity,
    rejection: WalletDomainError,
  ): Promise<WalletTransactionResponse> {
    return this.commandProcessor.execute(command.idempotencyKey, requestIdentity, () =>
      Promise.reject(new WalletDomainError(rejection.details)),
    );
  }

  private rejectedByConstraint(error: unknown): error is WalletDomainError {
    return error instanceof WalletDomainError && error.cause !== undefined;
  }

  private async requireWallet(
    client: WalletClient,
    command: BalanceCommand,
  ): Promise<WalletAccount> {
    if (!(await playerExists(client, command.playerId))) throw walletErrors.playerNotFound();
    const wallet = await findWallet(client, command.playerId, command.currency);
    if (!wallet) throw walletErrors.walletNotFound();
    return wallet;
  }

  private requestFingerprintDetail(command: BalanceCommand): string | undefined {
    if (command.operation === 'BET') return command.gameId;
    if (command.operation === 'WIN') return command.betTransactionId;
    return undefined;
  }

  private async depositFunds(
    client: WalletClient,
    wallet: WalletAccount,
    command: DepositCommand,
    amount: MoneyAmount,
  ): Promise<WalletTransactionResponse> {
    const balance = await creditBalance(client, wallet.id, amount);
    const transaction = await appendTransaction(client, {
      walletId: wallet.id,
      type: 'DEPOSIT',
      amount,
      idempotencyKey: command.idempotencyKey,
    });
    return presentTransaction(transaction, balance);
  }

  private async debitAndRecord(
    client: WalletClient,
    wallet: WalletAccount,
    command: WithdrawalCommand | BetCommand,
    amount: MoneyAmount,
    transactionType: 'WITHDRAWAL' | 'BET',
  ): Promise<WalletTransactionResponse> {
    const balance = await debitBalanceIfSufficient(client, wallet.id, amount);
    if (!balance) {
      throw transactionType === 'WITHDRAWAL'
        ? walletErrors.insufficientWithdrawal()
        : walletErrors.insufficientBalance();
    }
    const transaction = await appendTransaction(client, {
      walletId: wallet.id,
      type: transactionType,
      amount,
      idempotencyKey: command.idempotencyKey,
      ...('gameId' in command ? { gameId: command.gameId } : {}),
    });
    return presentTransaction(transaction, balance);
  }

  private async settleWin(
    client: WalletClient,
    wallet: WalletAccount,
    command: WinCommand,
    amount: MoneyAmount,
  ): Promise<WalletTransactionResponse> {
    const bet = await lockTransaction(client, command.betTransactionId);
    if (!this.isValidBet(bet, wallet)) throw walletErrors.betNotFound();
    if (await hasCompletedWin(client, bet.id)) throw walletErrors.betAlreadySettled();
    // A rolled-back bet stays COMPLETED by design, so its refund is only visible as a referencing
    // ROLLBACK entry. Rollback already refuses to reverse a settled bet; without the mirror of that
    // check here, a rollback that lands first would refund the stake and still pay the win.
    if (await hasCompletedRollback(client, bet.id)) throw walletErrors.betVoidedByRollback();
    const balance = await creditBalance(client, wallet.id, amount);
    const transaction = await appendTransaction(client, {
      walletId: wallet.id,
      type: 'WIN',
      amount,
      idempotencyKey: command.idempotencyKey,
      referenceId: command.betTransactionId,
    });
    return presentTransaction(transaction, balance);
  }

  private async compensate(
    client: WalletClient,
    command: RollbackCommand,
  ): Promise<WalletTransactionResponse> {
    const original = await lockReversibleTransaction(client, command.transactionId);
    if (original?.playerId !== command.playerId) throw walletErrors.transactionNotFound();
    if (original.type === 'ROLLBACK' || original.status !== 'COMPLETED') {
      throw walletErrors.transactionNotReversible();
    }
    if (await hasCompletedRollback(client, original.id)) throw walletErrors.alreadyRolledBack();
    if (original.type === 'BET' && (await hasCompletedWin(client, original.id))) {
      throw walletErrors.transactionNotReversible();
    }

    const amount = MoneyAmount.fromDecimal(original.amount);
    const balance = await this.applyCompensation(client, original.walletId, original.type, amount);
    if (!balance) throw walletErrors.insufficientBalance();
    const transaction = await appendTransaction(client, {
      walletId: original.walletId,
      type: 'ROLLBACK',
      amount,
      referenceId: original.id,
      idempotencyKey: command.idempotencyKey,
    });
    return presentTransaction(transaction, balance);
  }

  private applyCompensation(
    client: WalletClient,
    walletId: string,
    originalType: LockedWalletTransaction['type'],
    amount: MoneyAmount,
  ): Promise<Decimal | null> {
    if (originalType === 'WITHDRAWAL' || originalType === 'BET') {
      return creditBalance(client, walletId, amount);
    }
    return debitBalanceIfSufficient(client, walletId, amount);
  }

  private isValidBet(
    bet: LockedWalletTransaction | null,
    wallet: WalletAccount,
  ): bet is LockedWalletTransaction {
    return Boolean(bet?.type === 'BET' && bet.status === 'COMPLETED' && bet.walletId === wallet.id);
  }
}
