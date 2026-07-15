import { createHash } from 'node:crypto';
import type { WalletOperation } from '@prisma/client';
import type { MoneyAmount } from './wallet.money';
import type { RequestIdentity } from './wallet.types';

export interface CanonicalRequestInput {
  operation: WalletOperation;
  playerId: string;
  currency: string;
  amount?: MoneyAmount;
  detail?: string;
}

export function canonicalizeRequest(input: CanonicalRequestInput): string {
  return JSON.stringify([
    'v1',
    input.operation,
    input.playerId,
    input.currency,
    input.amount?.serialize() ?? '',
    input.detail ?? '',
  ]);
}

export function createRequestIdentity(input: CanonicalRequestInput): RequestIdentity {
  const canonicalRequest = canonicalizeRequest(input);
  const requestHash = createHash('sha256').update(canonicalRequest).digest('hex');

  return {
    operation: input.operation,
    playerId: input.playerId,
    currency: input.currency,
    requestHash,
  };
}
