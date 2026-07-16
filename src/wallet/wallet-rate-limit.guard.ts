import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { WalletRequestLimiter } from './ports/wallet-request-limiter';

interface RateLimitedRequest {
  params: { id?: string };
  ip?: string;
  socket?: { remoteAddress?: string };
}

/**
 * Abuse protection belongs in front of the resource it protects, so a shed request never reaches
 * PostgreSQL. Applied per mutating route rather than to the controller, which would also meter
 * reads. A replay consumes quota like any other request: it is real work arriving over the wire.
 */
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
