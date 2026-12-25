import { builtinModules, createRequire } from 'node:module'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'
import { builtinRules } from 'eslint/use-at-your-own-risk'

type BundleOptions = {
  /** Source of the module that exports the Biome rules. */
  contents: string
  /** Directory that relative imports in `contents` are resolved from. */
  resolveDir: string
  outfile: string
  /** Core ESLint rules to include. Other names are ignored. */
  coreRules: string[]
}

const require = createRequire(import.meta.url)

/** Path of a sibling module that runs inside Biome, as `.ts` in the source and `.mjs` in the build. */
export const getRuntimePath = (name: string) =>
  fileURLToPath(new URL(`./${name}${extname(import.meta.url)}`, import.meta.url))

// The minified build that esquery resolves to by default overflows Biome's stack while loading.
const unminifiedEsquery: Plugin = {
  name: 'unminified-esquery',
  setup: ({ onResolve, resolve }) => {
    onResolve({ filter: /^esquery$/ }, async ({ importer, kind, resolveDir }) => {
      const result = await resolve('esquery/dist/esquery.js', { importer, kind, resolveDir })
      // A release without this file may load fine, so leave it to the default resolution.
      return result.errors.length > 0 ? undefined : result
    })
  },
}

// Every thread parses the whole bundle, so unused rules slow down each run. Their names stay defined
// because ESLint reports `eslint-disable` comments for unknown rules.
const onlyCoreRules = (names: string[]): Plugin => ({
  name: 'only-core-rules',
  setup: ({ onLoad }) => {
    onLoad({ filter: /[\\/]eslint[\\/]lib[\\/]rules[\\/][^\\/]+\.js$/ }, ({ path }) => {
      const name = basename(path, '.js')
      if (!builtinRules.has(name) || names.includes(name)) return undefined
      return {
        contents: `
          const message = "This rule is not in the Biome plugin. Enable it in the ESLint config and rebuild."
          module.exports = {
            meta: { schema: false },
            create: (context) => ({ Program: (node) => context.report({ node, message }) }),
          }`,
      }
    })
  },
})

// pathe needs nothing from Node.js and accepts the paths of every platform.
const portablePath: Plugin = {
  name: 'portable-path',
  setup: ({ onResolve }) => {
    onResolve({ filter: /^(node:)?path(\/(posix|win32))?$/ }, () => ({
      path: require.resolve('pathe'),
    }))
  },
}

const createNodeModuleStub = (id: string) => {
  const functionNames = Object.entries(Object.getOwnPropertyDescriptors(require(id)))
    .filter(([, { value }]) => typeof value === 'function')
    .map(([name]) => name)
  return `
    const unavailable = (name) => function () {
      throw new Error(name + " is not available in Biome plugins.")
    }
    module.exports = unavailable(${JSON.stringify(id)})
    for (const name of ${JSON.stringify(functionNames)}) {
      Object.defineProperty(module.exports, name, {
        enumerable: true,
        value: unavailable(${JSON.stringify(`${id}.`)} + name),
      })
    }`
}

const getPackageName = (path: string) =>
  /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(path)?.[1].replace('\\', '/') ?? path

const nodeModuleStubs = (onImport: (importer: string, id: string) => void): Plugin => ({
  name: 'node-module-stubs',
  setup: ({ onLoad, onResolve }) => {
    const names = builtinModules
      .filter((id) => !id.startsWith('_'))
      .map((id) => id.replace(/^node:/, ''))
      .join('|')
    onResolve({ filter: new RegExp(`^(node:)?(${names})$`) }, ({ importer, path }) => {
      const id = `node:${path.replace(/^node:/, '')}`
      onImport(importer, id)
      return { namespace: 'node-module-stub', path: id }
    })
    onLoad({ filter: /.*/, namespace: 'node-module-stub' }, ({ path }) => ({
      contents: createNodeModuleStub(path),
    }))
  },
})

/**
 * Bundles a module for Biome's JavaScript engine.
 *
 * Returns the Node.js modules that each bundled package imports. They are replaced with stubs that
 * throw when called.
 */
export const bundlePlugin = async ({ contents, resolveDir, outfile, coreRules }: BundleOptions) => {
  const nodeModules = new Map<string, Set<string>>()
  await build({
    bundle: true,
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.TIMING': 'undefined' },
    external: ['@biomejs/runtime/plugin'],
    format: 'esm',
    inject: [getRuntimePath('shims/globals')],
    outfile,
    platform: 'browser',
    plugins: [
      portablePath,
      unminifiedEsquery,
      onlyCoreRules(coreRules),
      nodeModuleStubs((importer, id) => {
        const name = getPackageName(importer)
        nodeModules.set(name, (nodeModules.get(name) ?? new Set()).add(id))
      }),
    ],
    stdin: { contents, resolveDir },
  })
  return Object.fromEntries([...nodeModules].map(([name, ids]) => [name, [...ids].sort()]))
}
