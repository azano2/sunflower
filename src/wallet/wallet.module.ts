import { Module } from '@nestjs/common';
import { WalletController } from './http/wallet.controller';
import { WalletOperationLoggingInterceptor } from './http/wallet-operation-logging.interceptor';
import { WalletHttpResponseWriter } from './http/wallet-http-response.writer';
import { IdempotentWalletCommandExecutor } from './idempotent-wallet-command.executor';
import { WalletCommandService } from './wallet-command.service';
import { WalletCommandRepository } from './ports/wallet-command.repository';
import { WalletQueryRepository } from './ports/wallet-query.repository';
import { WalletRequestLimiter } from './ports/wallet-request-limiter';
import { WalletBalanceCache } from './ports/wallet-balance-cache';
import { RedisConnection } from './infrastructure/redis/redis-connection';
import { RedisWalletRequestLimiter } from './infrastructure/redis/redis-wallet-request-limiter';
import { RedisWalletBalanceCache } from './infrastructure/redis/redis-wallet-balance-cache';
import { WalletQueryService } from './wallet-query.service';
import { WalletRateLimitGuard } from './http/wallet-rate-limit.guard';
import { PrismaWalletRepository } from './infrastructure/prisma/prisma-wallet.repository';

@Module({
  controllers: [WalletController],
  providers: [
    RedisConnection,
    { provide: WalletRequestLimiter, useClass: RedisWalletRequestLimiter },
    { provide: WalletBalanceCache, useClass: RedisWalletBalanceCache },
    PrismaWalletRepository,
    { provide: WalletCommandRepository, useExisting: PrismaWalletRepository },
    { provide: WalletQueryRepository, useExisting: PrismaWalletRepository },
    WalletRateLimitGuard,
    WalletOperationLoggingInterceptor,
    WalletHttpResponseWriter,
    IdempotentWalletCommandExecutor,
    WalletCommandService,
    WalletQueryService,
  ],
  exports: [WalletCommandService, WalletQueryService, WalletHttpResponseWriter],
})
export class WalletModule {}
