import { defineConfig } from '@playwright/test';
const baseURL = 'http://127.0.0.1:18536';
process.env.BASE_URL = baseURL;
process.env.KETO_MONTH_REVIEW_TEST = '1';
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'month-review.spec.ts', workers: 1,
  timeout: 45000, expect: { timeout: 6000 },
  use: { baseURL, headless: true, trace: 'off' },
  webServer: {
    command: 'node scripts/kitchen-review.cjs && node scripts/month-preview.cjs && python scripts/pilot_test_server.py --month-review --port 18536 --dist output/month/owner/app --catalog dist/released-catalog.json',
    url: baseURL + '/api/health', reuseExistingServer: false,
  },
});
