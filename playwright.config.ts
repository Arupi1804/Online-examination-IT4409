import { randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
if (!databaseUrl || !redisUrl) {
  throw new Error(
    'Set DATABASE_URL and REDIS_URL for the root E2E test services.',
  );
}

const serverPort = '3001';
const clientPort = 5175;
const baseURL = `http://localhost:${clientPort}`;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['**/workspace.spec.ts', '**/student-live.spec.ts'],
  workers: 1,
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL },
    },
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command:
        'pnpm --filter @online-exam/shared build && pnpm --filter @online-exam/server build && pnpm --filter @online-exam/server start',
      env: {
        SERVER_PORT: serverPort,
        CLIENT_ORIGIN: baseURL,
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl,
        SESSION_SECRET: randomBytes(32).toString('hex'),
        APP_ENV: 'dev',
        COOKIE_SECURE: 'false',
        TRUST_PROXY_HOPS: '0',
      },
      url: `http://127.0.0.1:${serverPort}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 120000,
    },
    {
      command: `pnpm --filter @online-exam/client dev --port ${clientPort}`,
      env: {
        SERVER_PORT: serverPort,
        VITE_USE_MOCK: 'false',
        VITE_TEACHER_DATA_MODE: 'api',
        VITE_API_URL: '',
        VITE_REALTIME_URL: '',
      },
      url: `http://127.0.0.1:${clientPort}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
