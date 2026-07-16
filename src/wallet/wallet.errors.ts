export type WalletErrorCode =
  | 'INSUFFICIENT_BALANCE'
  | 'BET_NOT_FOUND'
  | 'BET_ALREADY_SETTLED'
  | 'TRANSACTION_NOT_FOUND'
  | 'TRANSACTION_NOT_REVERSIBLE'
  | 'ALREADY_ROLLED_BACK'
  | 'RATE_LIMITED'
  | 'PLAYER_NOT_FOUND'
  | 'WALLET_NOT_FOUND'
  | 'IDEMPOTENCY_KEY_CONFLICT'
  | 'TEMPORARY_UNAVAILABLE';

export interface WalletErrorDetails {
  code: WalletErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

export class WalletDomainError extends Error {
  constructor(readonly details: WalletErrorDetails) {
    super(details.message);
    this.name = 'WalletDomainError';
  }
}

export class ResolvedWalletDomainError extends WalletDomainError {
  constructor(
    error: WalletDomainError,
    readonly resolution: WalletCommandResolution,
  ) {
    super(error.details);
    this.name = 'ResolvedWalletDomainError';
  }
}

export function isWalletErrorCode(value: unknown): value is WalletErrorCode {
  return typeof value === 'string' && WALLET_ERROR_CODES.has(value as WalletErrorCode);
}

const WALLET_ERROR_CODES = new Set<WalletErrorCode>([
  'INSUFFICIENT_BALANCE',
  'BET_NOT_FOUND',
  'BET_ALREADY_SETTLED',
  'TRANSACTION_NOT_FOUND',
  'TRANSACTION_NOT_REVERSIBLE',
  'ALREADY_ROLLED_BACK',
  'RATE_LIMITED',
  'PLAYER_NOT_FOUND',
  'WALLET_NOT_FOUND',
  'IDEMPOTENCY_KEY_CONFLICT',
  'TEMPORARY_UNAVAILABLE',
]);

export const walletErrors = {
  insufficientBalance: () =>
    new WalletDomainError({
      code: 'INSUFFICIENT_BALANCE',
      message: 'Wallet balance is insufficient for this operation',
    }),
  insufficientWithdrawal: () =>
    new WalletDomainError({
      code: 'INSUFFICIENT_BALANCE',
      message: 'Wallet balance is insufficient for this withdrawal',
    }),
  betNotFound: () =>
    new WalletDomainError({
      code: 'BET_NOT_FOUND',
      message: 'The referenced bet was not found',
    }),
  betAlreadySettled: () =>
    new WalletDomainError({
      code: 'BET_ALREADY_SETTLED',
      message: 'The referenced bet is already settled',
    }),
  /**
   * A rolled-back bet is void: its stake is already refunded, so settling it would pay twice. The
   * supplied contract gives `win` only BET_NOT_FOUND and BET_ALREADY_SETTLED, and this is the
   * "reached a terminal outcome" case, so it reuses that code with an accurate message.
   */
  betVoidedByRollback: () =>
    new WalletDomainError({
      code: 'BET_ALREADY_SETTLED',
      message: 'The referenced bet was rolled back and cannot be settled',
    }),
  transactionNotFound: () =>
    new WalletDomainError({
      code: 'TRANSACTION_NOT_FOUND',
      message: 'Transaction was not found for this player',
    }),
  transactionNotReversible: () =>
    new WalletDomainError({
      code: 'TRANSACTION_NOT_REVERSIBLE',
      message: 'Transaction cannot be rolled back in its current state',
    }),
  alreadyRolledBack: () =>
    new WalletDomainError({
      code: 'ALREADY_ROLLED_BACK',
      message: 'Transaction has already been rolled back',
    }),
  rateLimited: (retryAfterSeconds: number) =>
    new WalletDomainError({
      code: 'RATE_LIMITED',
      message: 'Wallet request rate limit exceeded',
      retryAfterSeconds,
    }),
  playerNotFound: () =>
    new WalletDomainError({
      code: 'PLAYER_NOT_FOUND',
      message: 'Player was not found',
    }),
  walletNotFound: () =>
    new WalletDomainError({
      code: 'WALLET_NOT_FOUND',
      message: 'Wallet was not found for the requested currency',
    }),
  idempotencyConflict: () =>
    new WalletDomainError({
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      message: 'Idempotency key was already used for a different request',
    }),
  temporarilyUnavailable: () =>
    new WalletDomainError({
      code: 'TEMPORARY_UNAVAILABLE',
      message: 'Wallet service is temporarily unavailable',
    }),
};
import type { WalletCommandResolution } from './wallet.types';
