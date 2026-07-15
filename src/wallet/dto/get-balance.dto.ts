import { IsNotEmpty, IsString } from 'class-validator';

export class GetBalanceDto {
  @IsString()
  @IsNotEmpty()
  currency!: string;
}
