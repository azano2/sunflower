import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, from } from 'rxjs';
import { mergeMap } from 'rxjs/operators';

type RequestPredicate = (context: ExecutionContext) => boolean;

export class ConcurrencyBarrier {
  private arrivals = 0;
  private readonly release: Promise<void>;
  private resolveRelease!: () => void;
  private rejectRelease!: (error: Error) => void;
  private deadline?: NodeJS.Timeout;

  constructor(
    private readonly expectedArrivals: number,
    private readonly timeoutMilliseconds = 5_000,
  ) {
    this.release = new Promise<void>((resolve, reject) => {
      this.resolveRelease = resolve;
      this.rejectRelease = reject;
    });
  }

  arrive(): Promise<void> {
    this.startDeadline();
    this.arrivals += 1;

    if (this.arrivals === this.expectedArrivals) {
      this.finish();
    }

    return this.release;
  }

  private startDeadline(): void {
    if (this.deadline) return;
    this.deadline = setTimeout(() => {
      this.rejectRelease(
        new Error(
          `Concurrency barrier received ${this.arrivals}/${this.expectedArrivals} requests`,
        ),
      );
    }, this.timeoutMilliseconds);
  }

  private finish(): void {
    if (this.deadline) clearTimeout(this.deadline);
    this.resolveRelease();
  }
}

@Injectable()
export class ConcurrencyBarrierInterceptor implements NestInterceptor {
  constructor(
    private readonly barrier: ConcurrencyBarrier,
    private readonly shouldWait: RequestPredicate = () => true,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.shouldWait(context)) return next.handle();
    return from(this.barrier.arrive()).pipe(mergeMap(() => next.handle()));
  }
}
