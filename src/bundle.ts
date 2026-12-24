import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'

export type BundlePluginOptions = {
  /** Module that exports the rules created with `createEslintRule()`. */
  entry: string
  /** Path of the plugin file to write. */
  outfile: string
}

// Keeps the extension of this module, which is `.ts` in the source and `.mjs` in the build.
const getShimPath = (name: string) =>
  fileURLToPath(new URL(`./shims/${name}${extname(import.meta.url)}`, import.meta.url))

// The minified build that esquery resolves to by default overflows Biome's stack while loading.
const unminifiedEsquery: Plugin = {
  name: 'unminified-esquery',
  setup: ({ onResolve, resolve }) => {
    onResolve({ filter: /^esquery$/ }, ({ importer, kind, resolveDir }) =>
      resolve('esquery/dist/esquery.js', { importer, kind, resolveDir }),
    )
  },
}

/**
 * Bundles ESLint, its plugins and their config into one file that Biome can load as a plugin.
 *
 * @example
 * await bundlePlugin({ entry: 'biome-eslint.entry.js', outfile: 'biome-eslint.js' })
 */
export const bundlePlugin = async ({ entry, outfile }: BundlePluginOptions) => {
  await build({
    alias: { 'node:path': getShimPath('path'), path: getShimPath('path') },
    bundle: true,
    define: { 'process.env.TIMING': 'undefined' },
    entryPoints: [entry],
    external: ['@biomejs/runtime/plugin'],
    format: 'esm',
    inject: [getShimPath('globals')],
    outfile,
    platform: 'browser',
    plugins: [unminifiedEsquery],
  })
}
