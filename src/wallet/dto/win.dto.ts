import { IsNumber, IsPositive, IsString, MinLength } from 'class-validator';
import { IsMoneyAmount } from './is-money-amount.decorator';

export class WinDto {
  @IsNumber()
  @IsPositive()
  @IsMoneyAmount()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  @MinLength(1)
  betTransactionId!: string;
}
