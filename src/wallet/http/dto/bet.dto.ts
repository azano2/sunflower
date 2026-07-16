import { IsString, MinLength } from 'class-validator';
import { IsMoneyAmount } from './is-money-amount.decorator';

export class BetDto {
  @IsMoneyAmount()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  @MinLength(1)
  gameId!: string;
}
