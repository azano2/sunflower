import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { walletConfiguration } from '../../wallet.config';

@Injectable()
export class RedisConnection implements OnModuleDestroy {
  private client?: Redis;
  private unavailableUntil = 0;

  async execute<T>(operation: (client: Redis) => Promise<T>): Promise<T> {
    if (Date.now() < this.unavailableUntil) throw new Error('Redis is temporarily unavailable');

    try {
      const client = this.getClient();
      if (client.status === 'wait') await client.connect();
      return await operation(client);
    } catch (error) {
      await this.markUnavailable();
      throw new Error('Redis is temporarily unavailable', { cause: error });
    }
  }

  async onModuleDestroy(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    if (client.status !== 'ready') {
      await this.disconnect(client);
      return;
    }

    const ended = new Promise<void>((resolve) => client.once('end', resolve));
    try {
      await client.quit();
      await ended;
    } catch {
      await this.disconnect(client);
    }
  }

  private getClient(): Redis {
    if (this.client) return this.client;
    this.client = new Redis(walletConfiguration().redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: 250,
      retryStrategy: () => null,
    });
    this.client.on('error', () => undefined);
    return this.client;
  }

  private async markUnavailable(): Promise<void> {
    this.unavailableUntil = Date.now() + 1_000;
    const client = this.client;
    this.client = undefined;
    if (client) await this.disconnect(client);
  }

  private async disconnect(client: Redis): Promise<void> {
    if (client.status === 'end') return;
    const ended = new Promise<void>((resolve) => client.once('end', resolve));
    client.disconnect();
    await ended;
  }
}
