import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

// Mirror the TypeScript path alias under Node when exercising API routes.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    // These suites use node:test (including Node's built-in SQLite).
    // npm test runs them separately so neither runner silently skips them.
    exclude: [
      ...configDefaults.exclude,
      'supabase/tests/fiuu_gmail_retention.test.mjs',
      'supabase/tests/fiuu_gmail_restore_rehearsal.test.mjs',
    ],
  },
});
