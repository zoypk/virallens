import { defineConfig, devices } from '@playwright/test';
import { testDatabaseUrl } from './tests/support/database.js';

testDatabaseUrl();
const baseURL = `http://127.0.0.1:${process.env.E2E_PORT ?? 43128}`;

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.browser.spec.ts',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: { ...devices['Desktop Chrome'], baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'node --import tsx tests/support/browser-server.ts',
    url: `${baseURL}/health/ready`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
