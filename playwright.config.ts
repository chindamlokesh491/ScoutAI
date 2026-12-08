import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  use: {
    baseURL: process.env.SCOUTAI_E2E_URL || 'http://127.0.0.1:4173',
    channel: process.env.SCOUTAI_BROWSER_CHANNEL || undefined,
  },
  webServer: process.env.SCOUTAI_E2E_URL ? undefined : {
    command: 'npm run preview -w frontend -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
