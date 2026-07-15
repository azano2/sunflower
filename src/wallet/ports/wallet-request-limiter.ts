export interface WalletRequestLimitContext {
  playerId: string;
  clientIp?: string;
}

export abstract class WalletRequestLimiter {
  abstract assertAllowed(context: WalletRequestLimitContext): Promise<void>;
}
