import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 30000,
  use: {
    baseURL: 'https://dev.aregoland.eu',
    headless: true,
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
  },
  timeout: 60000,
});
