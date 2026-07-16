import type { Decimal } from 'decimal.js';
import type {
  BalanceResponse,
  HistoryResponse,
  TransactionStatus,
  TransactionType,
  WalletTransactionResponse,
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

export function presentTransaction(
  transaction: TransactionRecord,
  balance: Decimal,
): WalletTransactionResponse {
  return {
    transaction: {
      id: transaction.id,
      type: transaction.type,
      amount: formatMoney(transaction.amount),
      status: transaction.status,
      ...(transaction.referenceId ? { referenceId: transaction.referenceId } : {}),
    },
    balance: formatMoney(balance),
  };
}

export function presentHistory(
  transactions: HistoryTransaction[],
  page: number,
  limit: number,
  total: number,
): HistoryResponse {
  return {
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
}

export function presentBalance(currency: string, balance: string): BalanceResponse {
  return { currency, balance };
}
