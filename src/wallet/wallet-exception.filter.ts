import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { WalletDomainError } from './wallet.errors';
import { walletFailure } from './wallet-operation-results';
import { WalletHttpResponseMapper } from './wallet-http-response.mapper';

interface ErrorEnvelope {
  error: string;
  message: string;
}

interface HttpResponse {
  status(code: number): { json(body: ErrorEnvelope): void };
  setHeader(name: string, value: string): void;
}

interface ErrorMapping {
  status: number;
  body: ErrorEnvelope;
  headers?: Record<string, string>;
}

@Catch()
export class WalletExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(WalletExceptionFilter.name);

  constructor(private readonly httpResponseMapper: WalletHttpResponseMapper) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<HttpResponse>();
    const mapped = this.map(exception);
    for (const [name, value] of Object.entries(mapped.headers ?? {})) {
      response.setHeader(name, value);
    }
    response.status(mapped.status).json(mapped.body);
  }

  private map(exception: unknown): ErrorMapping {
    if (exception instanceof WalletDomainError) {
      const response = this.httpResponseMapper.toHttpResponse(walletFailure(exception));
      return {
        status: response.status,
        body: response.body as ErrorEnvelope,
        ...(response.headers ? { headers: response.headers } : {}),
      };
    }
    if (exception instanceof HttpException) return this.mapHttpException(exception);
    if (this.isRetryablePrismaError(exception)) return this.temporaryUnavailable();
    this.logger.error({ event: 'unhandled_http_exception', exception });
    return this.internalError();
  }

  private mapHttpException(exception: HttpException): ErrorMapping {
    const status = exception.getStatus();
    const body = exception.getResponse();
    if (this.isErrorEnvelope(body) && !Object.hasOwn(body, 'statusCode')) {
      return { status, body: { error: body.error, message: body.message } };
    }
    if (status === Number(HttpStatus.SERVICE_UNAVAILABLE)) return this.temporaryUnavailable();
    return {
      status,
      body: {
        error: status === Number(HttpStatus.BAD_REQUEST) ? 'VALIDATION_ERROR' : 'HTTP_ERROR',
        message: this.httpExceptionMessage(body, exception),
      },
    };
  }

  private httpExceptionMessage(body: string | object, exception: HttpException): string {
    if (typeof body === 'string') return body;
    const message = (body as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message) && typeof message[0] === 'string') return message[0];
    return exception.message;
  }

  private isErrorEnvelope(value: unknown): value is ErrorEnvelope {
    if (!value || typeof value !== 'object') return false;
    if (!Object.hasOwn(value, 'error') || !Object.hasOwn(value, 'message')) return false;
    const candidate = value as Record<string, unknown>;
    return typeof candidate.error === 'string' && typeof candidate.message === 'string';
  }

  private isRetryablePrismaError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const candidate = error as { name?: unknown; code?: unknown };
    return (
      candidate.name === 'PrismaClientKnownRequestError' &&
      typeof candidate.code === 'string' &&
      ['P2028', 'P2034'].includes(candidate.code)
    );
  }

  private temporaryUnavailable(): ErrorMapping {
    return {
      status: HttpStatus.SERVICE_UNAVAILABLE,
      body: {
        error: 'TEMPORARY_UNAVAILABLE',
        message: 'Wallet service is temporarily unavailable',
      },
    };
  }

  private internalError(): ErrorMapping {
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { error: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    };
  }
}
