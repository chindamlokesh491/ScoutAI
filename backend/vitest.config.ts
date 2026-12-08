import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20000,
    hookTimeout: 30000,
    env: {
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_ANON_KEY: 'unused-local-test-key',
      SUPABASE_SERVICE_ROLE_KEY: 'unused-local-test-service-role-key',
      CRON_SECRET: 'local-test-only-not-a-production-secret',
    },
  },
});
