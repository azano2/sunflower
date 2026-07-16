import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { WalletCommandService } from '../wallet-command.service';
import { WalletQueryService } from '../wallet-query.service';
import { WalletRateLimitGuard } from './wallet-rate-limit.guard';
import { BetDto } from './dto/bet.dto';
import { DepositDto } from './dto/deposit.dto';
import { GetBalanceDto } from './dto/get-balance.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';
import { IdempotencyKeyHeader, IdempotencyKeyPipe } from './dto/idempotency-key.pipe';
import { WinDto } from './dto/win.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { type WalletHttpResponse, WalletHttpResponseWriter } from './wallet-http-response.writer';
import { WalletOperationLoggingInterceptor } from './wallet-operation-logging.interceptor';
import { WalletOperationRoute } from './wallet-operation.decorator';

@Controller('players')
@UseGuards(ApiKeyGuard)
@UseInterceptors(WalletOperationLoggingInterceptor)
export class WalletController {
  constructor(
    private readonly walletCommands: WalletCommandService,
    private readonly walletQueries: WalletQueryService,
    private readonly responseWriter: WalletHttpResponseWriter,
  ) {}

  @Post(':id/wallet/deposit')
  @UseGuards(WalletRateLimitGuard)
  @WalletOperationRoute('DEPOSIT')
  async deposit(
    @Param('id') playerId: string,
    @Body() dto: DepositDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const execution = await this.walletCommands.deposit({
      operation: 'DEPOSIT',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
    });
    this.responseWriter.writeCommand(response, execution);
  }

  @Post(':id/wallet/withdraw')
  @UseGuards(WalletRateLimitGuard)
  @WalletOperationRoute('WITHDRAWAL')
  async withdraw(
    @Param('id') playerId: string,
    @Body() dto: WithdrawDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const execution = await this.walletCommands.withdraw({
      operation: 'WITHDRAWAL',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
    });
    this.responseWriter.writeCommand(response, execution);
  }

  @Post(':id/wallet/bet')
  @UseGuards(WalletRateLimitGuard)
  @WalletOperationRoute('BET')
  async bet(
    @Param('id') playerId: string,
    @Body() dto: BetDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const execution = await this.walletCommands.bet({
      operation: 'BET',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      gameId: dto.gameId,
      idempotencyKey,
    });
    this.responseWriter.writeCommand(response, execution);
  }

  @Post(':id/wallet/win')
  @UseGuards(WalletRateLimitGuard)
  @WalletOperationRoute('WIN')
  async win(
    @Param('id') playerId: string,
    @Body() dto: WinDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const execution = await this.walletCommands.win({
      operation: 'WIN',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      betTransactionId: dto.betTransactionId,
      idempotencyKey,
    });
    this.responseWriter.writeCommand(response, execution);
  }

  @Post(':id/wallet/rollback/:transactionId')
  @UseGuards(WalletRateLimitGuard)
  @WalletOperationRoute('ROLLBACK')
  async rollback(
    @Param('id') playerId: string,
    @Param('transactionId') transactionId: string,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const execution = await this.walletCommands.rollback({
      operation: 'ROLLBACK',
      playerId,
      transactionId,
      idempotencyKey,
    });
    this.responseWriter.writeCommand(response, execution);
  }

  @Get(':id/wallet/transactions')
  async getTransactions(
    @Param('id') playerId: string,
    @Query() query: GetTransactionsDto,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const result = await this.walletQueries.getTransactions(
      playerId,
      query.currency,
      query.page,
      query.limit,
    );
    this.responseWriter.writeSuccess(response, result);
  }

  @Get(':id/wallet/balance')
  async getBalance(
    @Param('id') playerId: string,
    @Query() query: GetBalanceDto,
    @Res() response: WalletHttpResponse,
  ): Promise<void> {
    const result = await this.walletQueries.getBalance(playerId, query.currency);
    this.responseWriter.writeSuccess(response, result);
  }
}
