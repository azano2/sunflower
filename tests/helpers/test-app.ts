import { INestApplication, NestInterceptor } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { WalletOperationLogger } from '../../src/wallet/wallet-operation.logger';

interface TestApplicationOptions {
  interceptors?: NestInterceptor[];
}

export async function createTestApplication(
  options: TestApplicationOptions = {},
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(WalletOperationLogger)
    .useValue({ record: () => undefined })
    .compile();
  const app = moduleRef.createNestApplication();

  for (const interceptor of options.interceptors ?? []) {
    app.useGlobalInterceptors(interceptor);
  }

  await app.listen(0, '127.0.0.1');
  return app;
}
