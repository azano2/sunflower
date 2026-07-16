export type WalletOperation = 'DEPOSIT' | 'WITHDRAWAL' | 'BET' | 'WIN' | 'ROLLBACK';
export type TransactionType = WalletOperation;
export type TransactionStatus = 'COMPLETED' | 'ROLLED_BACK';

import type { Decimal } from 'decimal.js';
import type { MoneyAmount } from './wallet.money';
import type { WalletErrorDetails } from './wallet.errors';

export interface WalletTransactionResult {
  id: string;
  type: TransactionType;
  amount: string;
  status: TransactionStatus;
  referenceId?: string | null;
}

export interface WalletCommandResult {
  transaction: WalletTransactionResult;
  balance: string;
}

export interface WalletCommandExecution {
  result: WalletCommandResult;
  resolution: WalletCommandResolution;
}

export type WalletCommandResolution =
  'executed' | 'replayed' | 'recovered' | 'conflict' | 'retryable' | 'failed';

export type StoredWalletCommandResult =
  | { kind: 'success'; result: WalletCommandResult }
  | { kind: 'rejection'; error: WalletErrorDetails };

export interface RequestIdentity {
  operation: WalletOperation;
  playerId: string;
  currency: string;
  requestHash: string;
}

interface WalletCommandBase {
  playerId: string;
  idempotencyKey: string;
}

interface AmountCommandBase extends WalletCommandBase {
  currency: string;
  amount: number;
}

export interface DepositCommand extends AmountCommandBase {
  operation: 'DEPOSIT';
}

export interface WithdrawalCommand extends AmountCommandBase {
  operation: 'WITHDRAWAL';
}

export interface BetCommand extends AmountCommandBase {
  operation: 'BET';
  gameId: string;
}

export interface WinCommand extends AmountCommandBase {
  operation: 'WIN';
  betTransactionId: string;
}

/** The four commands that move an amount into or out of one wallet. */
export type AmountCommand = DepositCommand | WithdrawalCommand | BetCommand | WinCommand;

export interface RollbackCommand extends WalletCommandBase {
  operation: 'ROLLBACK';
  transactionId: string;
}

export interface WalletHistoryTransactionResult extends WalletTransactionResult {
  createdAt: string;
}

export interface WalletHistoryResult {
  transactions: WalletHistoryTransactionResult[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface WalletBalanceResult {
  currency: string;
  balance: string;
}

export interface WalletAccount {
  id: string;
  playerId: string;
  currency: string;
  balance: Decimal;
}

export interface PlayerWalletLookup {
  playerFound: boolean;
  wallet: WalletAccount | null;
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

export interface WalletTransactionPage {
  entries: WalletLedgerEntry[];
  total: number;
}
