import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { type WalletHttpResponse, WalletHttpResponseWriter } from './wallet-http-response.writer';

@Catch()
export class WalletExceptionFilter implements ExceptionFilter {
  constructor(private readonly responseWriter: WalletHttpResponseWriter) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<WalletHttpResponse>();
    this.responseWriter.writeError(response, exception);
  }
}
