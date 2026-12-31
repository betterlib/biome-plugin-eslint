import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Some tests bundle ESLint and run Biome.
    hookTimeout: 120_000,
    // esbuild and Biome already use several CPUs for each test file.
    maxWorkers: '50%',
    testTimeout: 120_000,
  },
})
