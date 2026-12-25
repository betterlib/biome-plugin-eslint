import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Some tests bundle ESLint and run Biome.
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
})
