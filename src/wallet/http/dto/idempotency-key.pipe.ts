import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  PipeTransform,
} from '@nestjs/common';

export const IdempotencyKeyHeader = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined> }>();
    return request.headers['x-idempotency-key'];
  },
);

@Injectable()
export class IdempotencyKeyPipe implements PipeTransform<string | undefined, string> {
  transform(value: string | undefined): string {
    if (!value || value.trim().length === 0) {
      throw new BadRequestException({
        error: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'X-Idempotency-Key header is required',
      });
    }
    if (value.length > 255) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'X-Idempotency-Key header must be at most 255 characters',
      });
    }
    return value;
  }
}
