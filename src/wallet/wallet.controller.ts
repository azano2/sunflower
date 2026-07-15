import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { DepositDto } from './dto/deposit.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { BetDto } from './dto/bet.dto';
import { WinDto } from './dto/win.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';
import { GetBalanceDto } from './dto/get-balance.dto';
import { WalletCommandService } from './wallet-command.service';
import type { WalletRequestResult, WalletResponseBody } from './wallet.types';
import { IdempotencyKeyHeader, IdempotencyKeyPipe } from './dto/idempotency-key.pipe';
import { WalletHttpResponseMapper } from './wallet-http-response.mapper';
import { WalletQueryService } from './wallet-query.service';

@Controller('players')
@UseGuards(ApiKeyGuard)
export class WalletController {
  constructor(
    private readonly walletCommands: WalletCommandService,
    private readonly walletQueries: WalletQueryService,
    private readonly httpResponseMapper: WalletHttpResponseMapper,
  ) {}

  @Post(':id/wallet/deposit')
  @HttpCode(200)
  async deposit(
    @Param('id') playerId: string,
    @Body() dto: DepositDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Req() request: WalletHttpRequest,
  ) {
    const result = await this.walletCommands.deposit({
      operation: 'DEPOSIT',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
      clientIp: this.clientIp(request),
    });
    return this.respond(result);
  }

  @Post(':id/wallet/withdraw')
  @HttpCode(200)
  async withdraw(
    @Param('id') playerId: string,
    @Body() dto: WithdrawDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Req() request: WalletHttpRequest,
  ) {
    const result = await this.walletCommands.withdraw({
      operation: 'WITHDRAWAL',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      idempotencyKey,
      clientIp: this.clientIp(request),
    });
    return this.respond(result);
  }

  @Post(':id/wallet/bet')
  @HttpCode(200)
  async bet(
    @Param('id') playerId: string,
    @Body() dto: BetDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Req() request: WalletHttpRequest,
  ) {
    const result = await this.walletCommands.bet({
      operation: 'BET',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      gameId: dto.gameId,
      idempotencyKey,
      clientIp: this.clientIp(request),
    });
    return this.respond(result);
  }

  @Post(':id/wallet/win')
  @HttpCode(200)
  async win(
    @Param('id') playerId: string,
    @Body() dto: WinDto,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Req() request: WalletHttpRequest,
  ) {
    const result = await this.walletCommands.win({
      operation: 'WIN',
      playerId,
      amount: dto.amount,
      currency: dto.currency,
      betTransactionId: dto.betTransactionId,
      idempotencyKey,
      clientIp: this.clientIp(request),
    });
    return this.respond(result);
  }

  @Get(':id/wallet/transactions')
  async getTransactions(@Param('id') playerId: string, @Query() query: GetTransactionsDto) {
    const result = await this.walletQueries.getTransactions(
      playerId,
      query.currency,
      query.page,
      query.limit,
    );
    return this.respond(result);
  }

  @Get(':id/wallet/balance')
  async getBalance(@Param('id') playerId: string, @Query() query: GetBalanceDto) {
    const result = await this.walletQueries.getBalance(playerId, query.currency);
    return this.respond(result);
  }

  @Post(':id/wallet/rollback/:transactionId')
  @HttpCode(200)
  async rollback(
    @Param('id') playerId: string,
    @Param('transactionId') transactionId: string,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Req() request: WalletHttpRequest,
  ) {
    const result = await this.walletCommands.rollback({
      operation: 'ROLLBACK',
      playerId,
      transactionId,
      idempotencyKey,
      clientIp: this.clientIp(request),
    });
    return this.respond(result);
  }

  private respond(result: WalletRequestResult): WalletResponseBody {
    const response = this.httpResponseMapper.toHttpResponse(result);
    if (result.kind === 'failure') {
      throw new HttpException(response.body, response.status);
    }
    return response.body;
  }

  private clientIp(request: WalletHttpRequest): string | undefined {
    return request.ip ?? request.socket?.remoteAddress;
  }
}

interface WalletHttpRequest {
  ip?: string;
  socket?: { remoteAddress?: string };
}
