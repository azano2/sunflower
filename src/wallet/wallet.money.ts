import { Prisma } from '@prisma/client';

const MONEY_DECIMAL_PLACES = 2;
const MAX_MONEY_AMOUNT = new Prisma.Decimal('9999999999999999.99');

export function formatMoney(value: Prisma.Decimal): string {
  return value.toFixed(MONEY_DECIMAL_PLACES);
}

export class InvalidMoneyAmountError extends Error {
  constructor() {
    super('Amount must be positive, finite, within range, and have at most two decimal places');
    this.name = 'InvalidMoneyAmountError';
  }
}

export function isValidMoneyAmount(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;

  const amount = new Prisma.Decimal(value.toString());
  return amount.gt(0) && amount.decimalPlaces() <= 2 && amount.lte(MAX_MONEY_AMOUNT);
}

export class MoneyAmount {
  private constructor(private readonly value: Prisma.Decimal) {}

  static from(value: number): MoneyAmount {
    if (!isValidMoneyAmount(value)) throw new InvalidMoneyAmountError();
    return new MoneyAmount(new Prisma.Decimal(value.toString()));
  }

  static fromDecimal(value: Prisma.Decimal): MoneyAmount {
    if (
      !value.isFinite() ||
      !value.gt(0) ||
      value.decimalPlaces() > 2 ||
      value.gt(MAX_MONEY_AMOUNT)
    ) {
      throw new InvalidMoneyAmountError();
    }
    return new MoneyAmount(value);
  }

  decimal(): Prisma.Decimal {
    return this.value;
  }

  serialize(): string {
    return formatMoney(this.value);
  }
}
