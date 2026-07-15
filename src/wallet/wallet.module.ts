import { Module } from '@nestjs/common';
import { WalletController } from './wallet.controller';
import { WalletCommandProcessor } from './wallet-command.processor';
import { WalletOperationLogger } from './wallet-operation.logger';
import { WalletCommandService } from './wallet-command.service';
import { WalletRequestLimiter } from './ports/wallet-request-limiter';
import { RedisConnection } from './infrastructure/redis/redis-connection';
import { RedisWalletRequestLimiter } from './infrastructure/redis/redis-wallet-request-limiter';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import { RedisWalletBalanceCache } from './infrastructure/redis/redis-wallet-balance-cache';
import { WalletRepository } from './ports/wallet-repository';
import { PrismaWalletRepository } from './infrastructure/prisma/prisma-wallet.repository';
import { WalletHttpResponseMapper } from './wallet-http-response.mapper';
import { WalletCommandCoordinator } from './wallet-command.coordinator';
import { WalletQueryService } from './wallet-query.service';

@Module({
  controllers: [WalletController],
  providers: [
    RedisConnection,
    { provide: WalletRequestLimiter, useClass: RedisWalletRequestLimiter },
    { provide: WalletBalanceCache, useClass: RedisWalletBalanceCache },
    PrismaWalletRepository,
    { provide: WalletRepository, useExisting: PrismaWalletRepository },
    WalletOperationLogger,
    WalletCommandProcessor,
    WalletCommandCoordinator,
    WalletHttpResponseMapper,
    WalletCommandService,
    WalletQueryService,
  ],
  exports: [WalletCommandService, WalletQueryService, WalletHttpResponseMapper],
})
export class WalletModule {}
