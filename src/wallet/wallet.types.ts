import type { WalletErrorDetails } from './wallet.errors';

export type WalletOperation = 'DEPOSIT' | 'WITHDRAWAL' | 'BET' | 'WIN' | 'ROLLBACK';
export type TransactionType = WalletOperation;
export type TransactionStatus = 'COMPLETED' | 'ROLLED_BACK';

export interface WalletErrorBody {
  error: string;
  message: string;
}

export interface TransactionResponse {
  id: string;
  type: TransactionType;
  amount: string;
  status: TransactionStatus;
  referenceId?: string | null;
}

export interface WalletTransactionResponse {
  transaction: TransactionResponse;
  balance: string;
}

export type WalletSuccessBody = WalletTransactionResponse | HistoryResponse | BalanceResponse;
export type WalletResponseBody = WalletSuccessBody | WalletErrorBody;

interface WalletSuccess<TBody extends WalletSuccessBody> {
  kind: 'success';
  body: TBody;
}

export interface WalletFailure {
  kind: 'failure';
  error: WalletErrorDetails;
}

export type WalletCommandResult = WalletSuccess<WalletTransactionResponse> | WalletFailure;
export type WalletQueryResult = WalletSuccess<HistoryResponse | BalanceResponse> | WalletFailure;
export type WalletRequestResult = WalletCommandResult | WalletQueryResult;

export interface RequestIdentity {
  operation: WalletOperation;
  playerId: string;
  currency: string;
  requestHash: string;
}

interface WalletCommand {
  playerId: string;
  idempotencyKey: string;
  clientIp?: string;
}

interface AmountCommand extends WalletCommand {
  currency: string;
  amount: number;
}

export interface DepositCommand extends AmountCommand {
  operation: 'DEPOSIT';
}

export interface WithdrawalCommand extends AmountCommand {
  operation: 'WITHDRAWAL';
}

export interface BetCommand extends AmountCommand {
  operation: 'BET';
  gameId: string;
}

export interface WinCommand extends AmountCommand {
  operation: 'WIN';
  betTransactionId: string;
}

export type BalanceCommand = DepositCommand | WithdrawalCommand | BetCommand | WinCommand;

export interface RollbackCommand extends WalletCommand {
  operation: 'ROLLBACK';
  transactionId: string;
}

export interface HistoryTransactionResponse extends TransactionResponse {
  createdAt: string;
}

export interface HistoryResponse {
  transactions: HistoryTransactionResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface BalanceResponse {
  currency: string;
  balance: string;
}
