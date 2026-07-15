import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isValidMoneyAmount } from '../wallet.money';

export function IsMoneyAmount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isMoneyAmount',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options: {
        message:
          'amount must be positive, finite, within range, and have at most two decimal places',
        ...validationOptions,
      },
      validator: { validate: isValidMoneyAmount },
    });
  };
}
