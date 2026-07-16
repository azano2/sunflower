import type { Decimal } from 'decimal.js';
import type {
  AppendWalletTransaction,
  LockedWalletTransaction,
  PlayerWalletLookup,
  RequestIdentity,
  ReversibleWalletTransaction,
  StoredWalletCommandResult,
  TransactionType,
  WalletLedgerEntry,
} from '../wallet.types';
import type { MoneyAmount } from '../wallet.money';

export interface StoredWalletCommand {
  identity: RequestIdentity;
  result: StoredWalletCommandResult;
}

export interface WalletTransactionRepository {
  claimIdempotencyKey(key: string, identity: RequestIdentity): Promise<void>;
  storeCommandResult(key: string, result: StoredWalletCommandResult): Promise<void>;
  findPlayerWallet(playerId: string, currency: string): Promise<PlayerWalletLookup>;
  creditBalance(walletId: string, amount: MoneyAmount): Promise<Decimal>;
  debitBalanceIfSufficient(walletId: string, amount: MoneyAmount): Promise<Decimal | null>;
  lockTransaction(transactionId: string): Promise<LockedWalletTransaction | null>;
  lockReversibleTransaction(transactionId: string): Promise<ReversibleWalletTransaction | null>;
  findCompletedReferenceTypes(referenceId: string): Promise<Set<TransactionType>>;
  appendTransaction(input: AppendWalletTransaction): Promise<WalletLedgerEntry>;
}

export abstract class WalletCommandRepository {
  abstract findStoredCommand(key: string): Promise<StoredWalletCommand | null>;
  abstract findTransactionCurrency(transactionId: string): Promise<string | null>;
  abstract executeAtomically<T>(
    work: (transaction: WalletTransactionRepository) => Promise<T>,
  ): Promise<T>;
}

export class IdempotencyClaimConflictError extends Error {
  constructor() {
    super('Idempotency key was claimed concurrently');
    this.name = 'IdempotencyClaimConflictError';
  }
}

export class AmbiguousWalletTransactionError extends Error {
  constructor(readonly cause: unknown) {
    super('Wallet transaction completion is unknown');
    this.name = 'AmbiguousWalletTransactionError';
  }
}

export class InvalidStoredWalletCommandError extends Error {
  constructor() {
    super('Stored wallet command result is incomplete or invalid');
    this.name = 'InvalidStoredWalletCommandError';
  }
}
