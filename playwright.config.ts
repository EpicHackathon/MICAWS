import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './checks/ui',
  testMatch: '**/*.ui.ts',
  outputDir: '.cache/ui-checks',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    browserName: 'chromium',
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'desktop-1280', use: { viewport: { width: 1280, height: 850 } } },
    { name: 'mobile-390', use: { viewport: { width: 390, height: 850 } } },
  ],
});
