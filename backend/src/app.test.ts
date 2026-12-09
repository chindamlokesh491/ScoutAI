import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './app.js';

describe('API entry points', () => {
  it('reports availability without exposing configuration', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body).toEqual({ ok: true, service: 'ScoutAI API' });
  });
  it.each(['/api/requests', '/api/listings', '/api/messages', '/api/settings'])('requires authentication for %s', async path => {
    await request(app).get(path).expect(401, { error: 'Sign in required' });
  });
  it('requires authentication to stop a run', async () => {
    await request(app).post('/api/requests/10000000-0000-4000-8000-000000000001/pause')
      .expect(401, { error: 'Sign in required' });
  });
  it.each(['/api/internal/tick', '/api/internal/mail-check'])('requires the worker secret for %s', async path => {
    await request(app).post(path).set('Authorization', 'Bearer invalid')
      .set('x-cron-secret', 'wrong-secret').expect(401, { error: 'Unauthorized worker' });
  });
  it('reports the absent mailbox without attempting a send', async () => {
    await request(app).post('/api/internal/mail-check').set('x-cron-secret', process.env.CRON_SECRET!)
      .expect(200, { configured: false, smtp: false, imap: false });
  });
});
