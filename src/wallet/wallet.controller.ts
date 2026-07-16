import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { WalletRateLimitGuard } from './wallet-rate-limit.guard';
import { DepositDto } from './dto/deposit.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { BetDto } from './dto/bet.dto';
import { WinDto } from './dto/win.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';
import { GetBalanceDto } from './dto/get-balance.dto';
import { WalletCommandService } from './wallet-command.service';
import { IdempotencyKeyHeader, IdempotencyKeyPipe } from './dto/idempotency-key.pipe';
import { WalletQueryService } from './wallet-query.service';

@Controller('players')
@UseGuards(ApiKeyGuard)
export class WalletController {
  constructor(
    private readonly walletCommands: WalletCommandService,
    private readonly walletQueries: WalletQueryService,
  ) {}

  @Post(':id/wallet/deposit')
  @UseGuards(WalletRateLimitGuard)
  @HttpCode(200)
  async deposit(
    @Param('id') playerId: string,
    @Body() dto: DepositDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
  ) {
    const result = await this.walletCommands.deposit({
      operation: 'DEPOSIT',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
    });
    return result;
  }

  @Post(':id/wallet/withdraw')
  @UseGuards(WalletRateLimitGuard)
  @HttpCode(200)
  async withdraw(
    @Param('id') playerId: string,
    @Body() dto: WithdrawDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
  ) {
    const result = await this.walletCommands.withdraw({
      operation: 'WITHDRAWAL',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
    });
    return result;
  }

  @Post(':id/wallet/bet')
  @UseGuards(WalletRateLimitGuard)
  @HttpCode(200)
  async bet(
    @Param('id') playerId: string,
    @Body() dto: BetDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
  ) {
    const result = await this.walletCommands.bet({
      operation: 'BET',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      gameId: dto.gameId,
      idempotencyKey,
    });
    return result;
  }

  @Post(':id/wallet/win')
  @UseGuards(WalletRateLimitGuard)
  @HttpCode(200)
  async win(
    @Param('id') playerId: string,
    @Body() dto: WinDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
  ) {
    const result = await this.walletCommands.win({
      operation: 'WIN',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      betTransactionId: dto.betTransactionId,
      idempotencyKey,
    });
    return result;
  }

  @Get(':id/wallet/transactions')
  async getTransactions(@Param('id') playerId: string, @Query() query: GetTransactionsDto) {
    const result = await this.walletQueries.getTransactions(
      playerId,
      query.currency,
      query.page,
      query.limit,
    );
    return result;
  }

  @Get(':id/wallet/balance')
  async getBalance(@Param('id') playerId: string, @Query() query: GetBalanceDto) {
    return this.walletQueries.getBalance(playerId, query.currency);
  }

  @Post(':id/wallet/rollback/:transactionId')
  @UseGuards(WalletRateLimitGuard)
  @HttpCode(200)
  async rollback(
    @Param('id') playerId: string,
    @Param('transactionId') transactionId: string,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
  ) {
    const result = await this.walletCommands.rollback({
      operation: 'ROLLBACK',
      playerId,
      transactionId,
      idempotencyKey,
    });
    return result;
  }
}
