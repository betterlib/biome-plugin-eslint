import { defineConfig } from 'tsdown'

const shared = { clean: true, dts: true, fixedExtension: true, format: 'esm' } as const

export default defineConfig([
  {
    ...shared,
    entry: ['src/index.ts', 'src/cli.ts'],
    target: 'node18.18',
    platform: 'node',
  },
  {
    ...shared,
    entry: {
      runtime: 'src/runtime.ts',
      'shims/*': ['src/shims/*.ts', '!src/shims/*.test.ts'],
    },
    // Biome provides this module when it loads the plugin
    deps: { neverBundle: ['@biomejs/runtime/plugin'] },
    // Runs inside Biome after `bundlePlugin()` has bundled it
    target: 'es2024',
    platform: 'neutral',
  },
])
