import { BadRequestException, Module, ValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { WalletModule } from './wallet/wallet.module';
import { WalletExceptionFilter } from './wallet/http/wallet-exception.filter';

@Module({
  imports: [PrismaModule, WalletModule],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: (errors) => {
          const firstError = errors[0];
          const message = firstError.constraints
            ? Object.values(firstError.constraints)[0]
            : 'Validation failed';
          return new BadRequestException({
            error: 'VALIDATION_ERROR',
            message,
          });
        },
      }),
    },
    {
      provide: APP_FILTER,
      useClass: WalletExceptionFilter,
    },
  ],
})
export class AppModule {}
