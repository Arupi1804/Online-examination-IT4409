import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

describe('Same-origin client hosting', () => {
  const origin = 'https://exam.onrender.com';
  const clientDist = mkdtempSync(join(tmpdir(), 'exam-client-'));
  afterAll(() => rmSync(clientDist, { recursive: true, force: true }));
  const html = '<div id="root"></div>';
  writeFileSync(join(clientDist, 'index.html'), html);
  writeFileSync(join(clientDist, 'app.js'), 'export {};');
  const app = createApp(origin, { clientDist });

  it.each(['/', '/login', '/teacher/exams', '/exam/123/take'])(
    'serves the React entry on direct navigation to %s',
    async (path) => {
      await request(app)
        .get(path)
        .accept('html')
        .expect(
          'Content-Security-Policy',
          /connect-src 'self' wss:\/\/exam\.onrender\.com/,
        )
        .expect(200, html);
    },
  );

  it('serves built assets and keeps the API on the same host', async () => {
    await request(app)
      .get('/app.js')
      .expect('Content-Type', /javascript/)
      .expect(200, 'export {};');
    await request(app)
      .get('/api/v1/health')
      .expect(200, { data: { status: 'ok' } });
  });

  it.each(['/api/v1/missing', '/socket.io/', '/assets/missing', '/missing.js'])(
    'does not return React for %s',
    async (path) => {
      const res = await request(app).get(path).accept('html').expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    },
  );

  it('preserves API-only mode and rejects missing production builds', async () => {
    await request(createApp(origin)).get('/login').accept('html').expect(404);
    expect(() =>
      createApp(origin, { clientDist: join(clientDist, 'missing') }),
    ).toThrow('Missing client build');
  });
});
