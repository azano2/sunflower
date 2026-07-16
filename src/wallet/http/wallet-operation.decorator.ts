import { SetMetadata } from '@nestjs/common';
import type { WalletOperation } from '../wallet.types';

export const WALLET_OPERATION_METADATA = 'walletOperation';

export const WalletOperationRoute = (operation: WalletOperation): MethodDecorator =>
  SetMetadata(WALLET_OPERATION_METADATA, operation);
