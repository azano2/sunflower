import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const applicationBoundaryFiles = [
  'wallet.controller.ts',
  'idempotency.ts',
  'wallet-command.service.ts',
  'wallet-query.service.ts',
  'wallet.money.ts',
  'wallet.types.ts',
  'wallet-operation-results.ts',
  'wallet-operation.logger.ts',
  'wallet-exception.filter.ts',
  'ports/wallet-repository.ts',
  'ports/wallet-request-limiter.ts',
];

describe('wallet dependency boundaries', () => {
  it.each(applicationBoundaryFiles)(
    '%s does not depend on generated ORM types or concrete adapters',
    (fileName) => {
      const imports = importedModules(walletSource(fileName));

      expect(imports).not.toContain('@prisma/client');
      expect(imports.some((moduleName) => moduleName.includes('/infrastructure/'))).toBe(false);
    },
  );

  it('keeps concrete adapter wiring in the wallet module', () => {
    const imports = importedModules(walletSource('wallet.module.ts'));

    expect(imports).toContain('./infrastructure/prisma/prisma-wallet.repository');
    expect(imports).toContain('./infrastructure/redis/redis-wallet-request-limiter');
  });
});

function importedModules(source: string): string[] {
  return Array.from(
    source.matchAll(/from\s+['"]([^'"]+)['"]/g),
    (match) => match[1],
  );
}

function walletSource(fileName: string): string {
  return readFileSync(resolve(process.cwd(), 'src', 'wallet', fileName), 'utf8');
}
