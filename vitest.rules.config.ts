import { defineConfig } from 'vitest/config';

// Emulator tests (rules + data layer); run via `npm run test:rules`.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
