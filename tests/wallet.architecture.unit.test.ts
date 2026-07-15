import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('wallet architecture boundaries', () => {
  it.each([
    'wallet.controller.ts',
    'wallet-command.service.ts',
    'wallet-query.service.ts',
    'wallet-command.coordinator.ts',
  ])(
    '%s does not import Prisma or concrete infrastructure',
    (fileName) => {
      const source = walletSource(fileName);

      expect(source).not.toMatch(/from ['"]@prisma\/client['"]/);
      expect(source).not.toMatch(/from ['"].*\/infrastructure\//);
      expect(source).not.toMatch(/PrismaService|Prisma\.TransactionClient|\$queryRaw/);
    },
  );

  it('binds the wallet repository port to the Prisma adapter in WalletModule', () => {
    const moduleSource = walletSource('wallet.module.ts');

    expect(moduleSource).toContain('PrismaWalletRepository');
    expect(moduleSource).toContain('{ provide: WalletRepository, useExisting: PrismaWalletRepository }');
  });

  it('injects the repository through its explicit port type', () => {
    const serviceSource = walletSource('wallet-command.service.ts');

    expect(serviceSource).not.toMatch(/repository:\s*unknown|as WalletRepository/);
  });

  it('separates command coordination from command-specific financial rules', () => {
    const serviceSource = walletSource('wallet-command.service.ts');
    const coordinatorSource = walletSource('wallet-command.coordinator.ts');

    expect(serviceSource).toContain('WalletCommandCoordinator');
    expect(serviceSource).not.toMatch(/executeMutationWork|executeHandlingIdempotencyConflict/);
    expect(serviceSource).toMatch(/depositFunds|debitAndRecord|settleWin|compensate/);
    expect(coordinatorSource).toContain('class WalletCommandCoordinator');
    expect(coordinatorSource).toContain('WalletCommandProcessor');
  });

  it('separates wallet queries and removes the test-only service pass-through', () => {
    const controllerSource = walletSource('wallet.controller.ts');
    const serviceSource = walletSource('wallet-command.service.ts');
    const querySource = walletSource('wallet-query.service.ts');

    expect(controllerSource).toContain('WalletQueryService');
    expect(serviceSource).not.toMatch(/getTransactions|\bgetBalance\b|executeIdempotently/);
    expect(querySource).toMatch(/class WalletQueryService|getTransactions|\bgetBalance\b/);
    expect(querySource).toContain('WalletBalanceCache');
  });

  it.each(['wallet-command.service.ts', 'wallet.errors.ts', 'wallet-operation-results.ts'])(
    '%s does not own HTTP transport concerns',
    (fileName) => {
      const source = walletSource(fileName);

      expect(source).not.toMatch(/StoredHttpResult|httpStatus|HttpException|HttpStatus/);
    },
  );
});

function walletSource(fileName: string): string {
  return readFileSync(resolve(process.cwd(), 'src', 'wallet', fileName), 'utf8');
}
