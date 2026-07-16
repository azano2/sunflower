import { Injectable, Logger } from '@nestjs/common';
import type { WalletOperation } from './wallet.types';

/** How the returned result was arrived at, not whether the caller should retry. */
export type WalletResultResolution =
  'executed' | 'replayed' | 'recovered' | 'conflict' | 'retryable' | 'failed';

export interface WalletOperationLogRecord {
  event: 'wallet_operation';
  operation: WalletOperation;
  playerId: string;
  httpStatus: number;
  resultCode: string;
  durationMs: number;
  resolution: WalletResultResolution;
  transactionId?: string;
}

@Injectable()
export class WalletOperationLogger {
  private readonly logger = new Logger(WalletOperationLogger.name);

  record(record: WalletOperationLogRecord): void {
    if (record.httpStatus >= 500) {
      this.logger.error(record);
      return;
    }
    if (record.httpStatus >= 400) {
      this.logger.warn(record);
      return;
    }
    this.logger.log(record);
  }
}
