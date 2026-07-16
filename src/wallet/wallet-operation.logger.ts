import { Injectable, Logger } from '@nestjs/common';
import type { WalletOperation } from './wallet.types';

export type WalletRetryClassification =
  'executed' | 'replayed' | 'recovered' | 'conflict' | 'retryable' | 'failed';

export interface WalletOperationLogRecord {
  event: 'wallet_operation';
  operation: WalletOperation;
  playerId: string;
  httpStatus: number;
  outcome: string;
  durationMs: number;
  retryClassification: WalletRetryClassification;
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
