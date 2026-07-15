import type { TransactionStatus, TransactionType } from '@prisma/client';
import type { Decimal } from 'decimal.js';
import type { WalletDomainError } from './wallet.errors';
import type {
  BalanceResponse,
  HistoryResponse,
  WalletCommandResult,
  WalletFailure,
  WalletQueryResult,
} from './wallet.types';
import { formatMoney } from './wallet.money';

interface TransactionRecord {
  id: string;
  type: TransactionType;
  amount: Decimal;
  status: TransactionStatus;
  referenceId: string | null;
}

interface HistoryTransaction extends TransactionRecord {
  createdAt: Date;
}

export function walletTransactionSuccess(
  transaction: TransactionRecord,
  balance: Decimal,
): WalletCommandResult {
  return {
    kind: 'success',
    body: {
      transaction: {
        id: transaction.id,
        type: transaction.type,
        amount: formatMoney(transaction.amount),
        status: transaction.status,
        ...(transaction.referenceId ? { referenceId: transaction.referenceId } : {}),
      },
      balance: formatMoney(balance),
    },
  };
}

export function transactionHistorySuccess(
  transactions: HistoryTransaction[],
  page: number,
  limit: number,
  total: number,
): WalletQueryResult {
  const body: HistoryResponse = {
    transactions: transactions.map((transaction) => ({
      id: transaction.id,
      type: transaction.type,
      amount: formatMoney(transaction.amount),
      status: transaction.status,
      ...(transaction.referenceId ? { referenceId: transaction.referenceId } : {}),
      createdAt: transaction.createdAt.toISOString(),
    })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
  return { kind: 'success', body };
}

export function walletFailure(error: WalletDomainError): WalletFailure {
  return { kind: 'failure', error: error.details };
}

export function walletBalanceSuccess(currency: string, balance: string): WalletQueryResult {
  const body: BalanceResponse = { currency, balance };
  return { kind: 'success', body };
}
