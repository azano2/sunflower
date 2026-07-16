import Decimal from 'decimal.js';

const MONEY_DECIMAL_PLACES = 2;
export const MAX_PUBLIC_MONEY_AMOUNT = '1000000000.00';
export const MONEY_AMOUNT_VALIDATION_MESSAGE =
  'amount must be positive, finite, no greater than 1000000000.00, and have at most two decimal places';
const MAX_PUBLIC_AMOUNT = new Decimal(MAX_PUBLIC_MONEY_AMOUNT);
const MAX_STORED_AMOUNT = new Decimal('9999999999999999.99');
const CENTS_PER_UNIT = new Decimal(100);

export function formatMoney(value: Decimal): string {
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

  const amount = new Decimal(value.toString());
  const cents = amount.times(CENTS_PER_UNIT);
  return amount.gt(0) && amount.lte(MAX_PUBLIC_AMOUNT) && cents.isInteger();
}

export class MoneyAmount {
  private constructor(private readonly value: Decimal) {}

  static from(value: number): MoneyAmount {
    if (!isValidMoneyAmount(value)) throw new InvalidMoneyAmountError();
    const cents = new Decimal(value.toString()).times(CENTS_PER_UNIT);
    return new MoneyAmount(cents.dividedBy(CENTS_PER_UNIT));
  }

  static fromDecimal(value: Decimal): MoneyAmount {
    if (
      !value.isFinite() ||
      !value.gt(0) ||
      value.decimalPlaces() > 2 ||
      value.gt(MAX_STORED_AMOUNT)
    ) {
      throw new InvalidMoneyAmountError();
    }
    return new MoneyAmount(new Decimal(value.toString()));
  }

  decimal(): Decimal {
    return this.value;
  }

  serialize(): string {
    return formatMoney(this.value);
  }
}
