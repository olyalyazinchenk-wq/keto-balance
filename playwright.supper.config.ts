import { defineConfig } from '@playwright/test';

// A separate temporary DB with the built release catalog and synthetic Telegram sessions.
const baseURL = 'http://127.0.0.1:18516';
process.env.KETO_RELEASE_SUPPER = '1';
process.env.BASE_URL = baseURL;
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['supper.spec.ts', 'garnet.spec.ts'],
  timeout: 45000,
  workers: 1,
  use: { baseURL, headless: true, trace: 'off' },
  webServer: {
    command: 'python scripts/pilot_test_server.py --port 18516 --dist dist --catalog dist/released-catalog.json',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
  },
});
