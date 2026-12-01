import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';

describe('GET /health', () => {
  it('reports ok', async () => {
    const response = await request(createApp()).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});

describe('GET /api/search', () => {
  it('is a stub for now', async () => {
    const response = await request(createApp()).get('/api/search');
    expect(response.status).toBe(501);
  });
});
