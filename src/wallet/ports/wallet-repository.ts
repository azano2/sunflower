import type { Decimal } from 'decimal.js';
import type { MoneyAmount } from '../wallet.money';
import type { TransactionStatus, TransactionType } from '../wallet.types';

export interface WalletAccount {
  id: string;
  playerId: string;
  currency: string;
  balance: Decimal;
}

export interface WalletLedgerEntry {
  id: string;
  walletId: string;
  type: TransactionType;
  status: TransactionStatus;
  amount: Decimal;
  referenceId: string | null;
  createdAt: Date;
}

export interface LockedWalletTransaction {
  id: string;
  walletId: string;
  type: TransactionType;
  status: TransactionStatus;
}

export interface ReversibleWalletTransaction extends LockedWalletTransaction {
  amount: Decimal;
  playerId: string;
  currency: string;
}

export interface AppendWalletTransaction {
  walletId: string;
  type: TransactionType;
  amount: MoneyAmount;
  idempotencyKey: string;
  referenceId?: string;
  gameId?: string;
}

export interface TransactionPage {
  entries: WalletLedgerEntry[];
  total: number;
}

export abstract class WalletRepository {
  abstract playerExists(playerId: string): Promise<boolean>;
  abstract findWallet(playerId: string, currency: string): Promise<WalletAccount | null>;
  abstract findTransactionCurrency(transactionId: string): Promise<string | null>;
  abstract listTransactions(
    walletId: string,
    page: number,
    limit: number,
  ): Promise<TransactionPage>;
  abstract creditBalance(walletId: string, amount: MoneyAmount): Promise<Decimal>;
  abstract debitBalanceIfSufficient(walletId: string, amount: MoneyAmount): Promise<Decimal | null>;
  abstract lockTransaction(transactionId: string): Promise<LockedWalletTransaction | null>;
  abstract lockReversibleTransaction(
    transactionId: string,
  ): Promise<ReversibleWalletTransaction | null>;
  abstract hasCompletedWin(betTransactionId: string): Promise<boolean>;
  abstract hasCompletedRollback(transactionId: string): Promise<boolean>;
  abstract appendTransaction(input: AppendWalletTransaction): Promise<WalletLedgerEntry>;
}
