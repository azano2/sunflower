import {
  formatMoney,
  InvalidMoneyAmountError,
  MoneyAmount,
  isValidMoneyAmount,
} from '../src/wallet/wallet.money';
import { Prisma } from '@prisma/client';
import {
  canonicalizeRequest,
  createRequestIdentity,
} from '../src/wallet/idempotency';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DepositDto } from '../src/wallet/http/dto/deposit.dto';
import { WithdrawDto } from '../src/wallet/http/dto/withdraw.dto';
import { BetDto } from '../src/wallet/http/dto/bet.dto';
import { WinDto } from '../src/wallet/http/dto/win.dto';
import { GetTransactionsDto } from '../src/wallet/http/dto/get-transactions.dto';

describe('money amount', () => {
  it.each([
    ['1', '1.00'],
    ['10.1', '10.10'],
    ['0.01', '0.01'],
  ])('formats Decimal %s as fixed-scale %s', (input, expected) => {
    expect(formatMoney(new Prisma.Decimal(input))).toBe(expected);
  });

  it.each([0, -1, 1.001, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_000_000_000])(
    'rejects invalid amount %p',
    (amount) => {
      expect(isValidMoneyAmount(amount)).toBe(false);
      expect(() => MoneyAmount.from(amount)).toThrow(InvalidMoneyAmountError);
    },
  );

  it.each([
    [0.01, '0.01'],
    [0.29, '0.29'],
    [999_999_999.99, '999999999.99'],
    [1_000_000_000, '1000000000.00'],
  ])('preserves exact supported cents for %p', (input, expected) => {
    const amount = MoneyAmount.from(input);

    expect(amount.serialize()).toBe(expected);
    expect(amount.decimal().times(100).isInteger()).toBe(true);
  });

  it.each([
    1_000_000_000.01,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_VALUE,
    Number.NEGATIVE_INFINITY,
  ])('rejects unsafe public amount %p', (amount) => {
    expect(isValidMoneyAmount(amount)).toBe(false);
    expect(() => MoneyAmount.from(amount)).toThrow(InvalidMoneyAmountError);
  });

  it.each([
    [1, '1.00'],
    [10.1, '10.10'],
    [0.01, '0.01'],
  ])('serializes %p as fixed-scale %s', (input, expected) => {
    expect(MoneyAmount.from(input).serialize()).toBe(expected);
  });
});

describe('idempotency request identity', () => {
  it('canonicalizes semantically equal numeric amounts identically', () => {
    const integerAmount = canonicalizeRequest({
      operation: 'DEPOSIT',
      playerId: 'player-1',
      currency: 'SC',
      amount: MoneyAmount.from(10),
    });
    const decimalAmount = canonicalizeRequest({
      operation: 'DEPOSIT',
      playerId: 'player-1',
      currency: 'SC',
      amount: MoneyAmount.from(10.0),
    });

    expect(integerAmount).toBe('["v1","DEPOSIT","player-1","SC","10.00",""]');
    expect(decimalAmount).toBe(integerAmount);
  });

  it('hashes the canonical operation-specific payload with SHA-256', () => {
    const identity = createRequestIdentity({
      operation: 'BET',
      playerId: 'player-1',
      currency: 'SC',
      amount: MoneyAmount.from(10),
      detail: 'game-7',
    });

    expect(identity).toEqual({
      operation: 'BET',
      playerId: 'player-1',
      currency: 'SC',
      requestHash: '6f9d9705b63be90d6b8056b11e76f4ed7bb87715a7d0aee64227e6fb27e97d49',
    });
  });
});

describe('wallet DTO validation', () => {
  it.each([0, -1, '10', Number.NaN, Number.POSITIVE_INFINITY, 1.001, 10_000_000_000_000_000])(
    'rejects invalid deposit amount %p',
    async (amount) => {
      const dto = plainToInstance(DepositDto, { amount, currency: 'SC' });
      expect(await validate(dto)).not.toHaveLength(0);
    },
  );

  it.each([DepositDto, WithdrawDto])('accepts exact two-decimal amounts for %p', async (Dto) => {
    const dto = plainToInstance(Dto, { amount: 10.25, currency: 'SC' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([DepositDto, WithdrawDto, BetDto, WinDto])(
    'rejects values above the public maximum for %p',
    async (Dto) => {
      const dto = plainToInstance(Dto, {
        amount: 1_000_000_000.01,
        currency: 'SC',
        gameId: 'game',
        betTransactionId: 'bet',
      });
      const errors = await validate(dto);

      expect(errors).not.toHaveLength(0);
      expect(errors[0].constraints).toMatchObject({
        isMoneyAmount:
          'amount must be positive, finite, no greater than 1000000000.00, and have at most two decimal places',
      });
    },
  );

  it('rejects empty currency and operation-specific references', async () => {
    const bet = plainToInstance(BetDto, { amount: 1, currency: '', gameId: '' });
    const win = plainToInstance(WinDto, {
      amount: 1,
      currency: '',
      betTransactionId: '',
    });

    expect(await validate(bet)).not.toHaveLength(0);
    expect(await validate(win)).not.toHaveLength(0);
  });

  it.each([
    { currency: 'SC', page: 0 },
    { currency: 'SC', limit: 0 },
    { currency: 'SC', limit: 101 },
  ])('rejects invalid transaction query %p', async (query) => {
    const dto = plainToInstance(GetTransactionsDto, query);
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
