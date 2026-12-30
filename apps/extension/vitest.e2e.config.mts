import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['e2e/**/*.test.ts'],
    exclude: process.env['E2E_FULL']
      ? configDefaults.exclude
      : [...configDefaults.exclude, 'e2e/hold.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    bail: 1,
    maxWorkers: 2,
  },
});
