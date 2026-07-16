import { registerDecorator, type ValidationOptions } from 'class-validator';
import { isValidMoneyAmount, MONEY_AMOUNT_VALIDATION_MESSAGE } from '../wallet.money';

export function IsMoneyAmount(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isMoneyAmount',
      target: target.constructor,
      propertyName: propertyKey.toString(),
      options: {
        message: MONEY_AMOUNT_VALIDATION_MESSAGE,
        ...validationOptions,
      },
      validator: { validate: isValidMoneyAmount },
    });
  };
}
