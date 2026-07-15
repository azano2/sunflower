import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  logger.log({ event: 'application_started', port });
}

if (process.env.NODE_ENV !== 'test') {
  bootstrap().catch((error: unknown) => {
    new Logger('Bootstrap').error({ event: 'application_start_failed', error });
    process.exitCode = 1;
  });
}
