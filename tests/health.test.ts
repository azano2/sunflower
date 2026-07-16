import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApplication } from './helpers/test-app';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApplication();
});

afterAll(async () => {
  await app.close();
});

describe('Health Check', () => {
  it('GET /health should return status ok', async () => {
    const response = await request(app.getHttpServer()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.timestamp).toBeDefined();
  });

  it('GET /health should NOT require API key', async () => {
    const response = await request(app.getHttpServer())
      .get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });
});

describe('API Key Guard', () => {
  it('should return 401 when API key is missing', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('UNAUTHORIZED');
    expect(response.body.message).toBe('Invalid or missing API key');
  });

  it('should return 401 when API key is wrong', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .set('X-API-Key', 'wrong-key')
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('UNAUTHORIZED');
    expect(response.body.message).toBe('Invalid or missing API key');
  });

  it('should allow a valid API key to reach wallet behavior', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', `health-${randomUUID()}`)
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('PLAYER_NOT_FOUND');
  });
});
