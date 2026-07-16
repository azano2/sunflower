import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { WalletRequestLimiter } from '../ports/wallet-request-limiter';

interface RateLimitedRequest {
  params: { id?: string };
  ip?: string;
  socket?: { remoteAddress?: string };
}

@Injectable()
export class WalletRateLimitGuard implements CanActivate {
  constructor(private readonly requestLimiter: WalletRequestLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RateLimitedRequest>();
    await this.requestLimiter.assertAllowed({
      playerId: request.params.id ?? 'unknown',
      clientIp: request.ip ?? request.socket?.remoteAddress,
    });
    return true;
  }
}
