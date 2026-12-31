import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { build, type Plugin } from 'esbuild'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { esModules, findProjectModules, toSourcePath } from './es-modules'
import { makeLargeFunctionsLazy } from './lazy-functions'
import {
  babelInsteadOfHermes,
  MODULE_LOCATION,
  missingPackages,
  moduleLocations,
  nodeModules,
  RESOLVE_FUNCTION,
} from './node-features'
import { createOmittedRule } from './omit-disabled-rules'
import type { FileRead } from './record-reads'
import { removeTypeChecker } from './remove-type-checker'
import { getRuntimePath } from './runtime-path'
import { shallowRecursion } from './shallow-recursion'

type BundleOptions = {
  /** Source of the module that exports the Biome rules. */
  contents: string
  /** Directory that relative imports in `contents` are resolved from. */
  resolveDir: string
  outfile: string
  /**
   * Directory that `files` and `ignores` patterns are relative to, given relative to the directory of
   * `outfile`. It is also the working directory inside Biome.
   */
  root?: string
  /** Core ESLint rules to include. Other names are ignored. */
  coreRules: string[]
  /** What the config read when Node.js loaded it, by path. Calls for the same paths then work. */
  reads?: Map<string, FileRead>
  /** Plugins that run before those of this package. */
  plugins?: Plugin[]
}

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
  setup: ({ onLoad, onResolve }) => {
    onResolve({ filter: /^\.\/[^/]+$/ }, ({ importer, path }) => {
      const name = path.slice(2)
      const isRuleList = /[\\/]eslint[\\/]lib[\\/]rules[\\/]index\.js$/.test(importer)
      if (!isRuleList || !builtinRules.has(name) || names.includes(name)) return undefined
      return { namespace: 'omitted-core-rule', path: 'omitted' }
    })
    onLoad({ filter: /.*/, namespace: 'omitted-core-rule' }, () => ({
      contents: `module.exports = ${createOmittedRule()}`,
    }))
  },
})

// Plugins read core rules from this module to extend them, so it needs all of them. The original
// also loads ESLint's CLI, which needs Node.js.
const coreRulesForPlugins: Plugin = {
  name: 'core-rules-for-plugins',
  setup: ({ onLoad }) => {
    onLoad({ filter: /[\\/]eslint[\\/]lib[\\/]unsupported-api\.js$/ }, ({ path }) => {
      const names = [...builtinRules.keys()]
      if (!names.every((name) => existsSync(join(dirname(path), 'rules', `${name}.js`)))) {
        return undefined
      }
      const loaders = names.map(
        (name) => `${JSON.stringify(name)}: () => require("./rules/${name}")`,
      )
      return {
        contents: `
          const loaders = { ${loaders.join(', ')} }
          class LazyRules extends Map {
            get(name) { return super.get(name)?.() }
            *entries() { for (const name of this.keys()) yield [name, this.get(name)] }
            *values() { for (const name of this.keys()) yield this.get(name) }
            [Symbol.iterator]() { return this.entries() }
            forEach(callback) { for (const [name, rule] of this) callback(rule, name, this) }
          }
          const builtinRules = new LazyRules()
          for (const name of Object.keys(loaders)) builtinRules.set(name, loaders[name])
          module.exports = { builtinRules }`,
        resolveDir: dirname(path),
      }
    })
  },
}

// Packages that import ESLint itself would otherwise bring in its CLI, which needs Node.js. Some
// extend its classes when they load, so the classes exist but cannot be created.
const universalEslint: Plugin = {
  name: 'universal-eslint',
  setup: ({ onLoad, onResolve, resolve }) => {
    onResolve({ filter: /^eslint$/ }, async ({ importer, kind, resolveDir }) => {
      const result = await resolve('eslint/universal', { importer, kind, resolveDir })
      return result.errors.length > 0 ? result : { namespace: 'eslint', path: result.path }
    })
    onLoad({ filter: /.*/, namespace: 'eslint' }, ({ path }) => ({
      contents: `
        const { Linter } = require(${JSON.stringify(path)})
        const { createUnavailableError } = require(${JSON.stringify(getRuntimePath('shims/unavailable'))})
        const unavailableClass = (name) => class {
          static version = Linter.version
          constructor() { throw createUnavailableError(name) }
        }
        module.exports = {
          ESLint: unavailableClass("ESLint"),
          Linter,
          RuleTester: unavailableClass("RuleTester"),
          SourceCode: unavailableClass("SourceCode"),
        }`,
      resolveDir: dirname(path),
    }))
  },
}

// In Node.js, these parsers look for the copy that ESLint uses. ESLint cannot use the scopes that an
// older copy creates.
const scopesForComponentParsers: Plugin = {
  name: 'scopes-for-component-parsers',
  setup: ({ onResolve, resolve }) => {
    onResolve({ filter: /^eslint-scope$/ }, async ({ importer, kind, resolveDir }) => {
      if (!/[\\/](?:astro|svelte|vue)-eslint-parser[\\/]/.test(importer)) return undefined
      const eslint = await resolve('eslint/universal', { importer, kind, resolveDir })
      if (eslint.errors.length > 0) return undefined
      const { errors, path } = await resolve('eslint-scope', {
        importer: eslint.path,
        kind,
        resolveDir: dirname(eslint.path),
      })
      return errors.length > 0 ? undefined : { path }
    })
  },
}

// Every thread parses the whole bundle, and a string parses much faster than an object literal.
const largeJson: Plugin = {
  name: 'large-json',
  setup: ({ onLoad }) => {
    onLoad({ filter: /\.json$/, namespace: 'file' }, async ({ path }) => {
      const text = await readFile(path, 'utf8')
      // esbuild drops the unused properties of smaller files, such as package.json.
      if (text.length < 10_000) return undefined
      const json = JSON.stringify(JSON.stringify(JSON.parse(text.replace(/^\ufeff/, ''))))
      return { contents: `module.exports = JSON.parse(${json})`, loader: 'js' }
    })
  },
}

// The data for comparing strings and parsing URLs is large, so a thread only loads it when needed.
const globals: Plugin = {
  name: 'globals',
  setup: ({ onLoad, onResolve }) => {
    // Configs import a package that is also called `globals`.
    onResolve({ filter: /^biome-plugin-eslint:globals$/ }, ({ path }) => ({
      namespace: 'globals',
      path,
    }))
    onLoad({ filter: /.*/, namespace: 'globals' }, () => ({
      contents: `
        import ${JSON.stringify(getRuntimePath('shims/globals'))}
        const load = () => require(${JSON.stringify(getRuntimePath('shims/collator'))})
        // An engine with its own collator also compares strings correctly.
        if (!Intl.Collator) {
          Intl.Collator = function Collator(locales, options) {
            if (!new.target) return new Collator(locales, options)
            let collator
            this.compare = (a, b) => {
              collator ??= load().createCollator(locales, options)
              return collator.compare(a, b)
            }
          }
          // The method of the engine compares code units.
          Object.defineProperty(String.prototype, "localeCompare", {
            configurable: true,
            value: function localeCompare(other, locales, options) {
              return load().createCollator(locales, options).compare(this, other)
            },
            writable: true,
          })
        }

        // Only the modules of packages declare these variables themselves.
        for (const name of ${JSON.stringify(Object.values(MODULE_LOCATION))}) globalThis[name] = undefined

        let urlModule
        const loadUrlModule = () => (urlModule ??= require("whatwg-url"))
        const lazyUrlClass = (name) => new Proxy(function () {}, {
          construct: (_target, args) => new (loadUrlModule()[name])(...args),
          get: (_target, key) => {
            // ESLint checks values with \`instanceof\`, which must not load the module.
            if (key === Symbol.hasInstance) {
              return (value) => Boolean(urlModule) && value instanceof urlModule[name]
            }
            return loadUrlModule()[name][key]
          },
        })
        globalThis.URL ??= lazyUrlClass("URL")
        globalThis.URLSearchParams ??= lazyUrlClass("URLSearchParams")`,
      resolveDir: dirname(getRuntimePath('runtime')),
    }))
  },
}

/** Returns the environment variables that the files name, but not the others, which may be secrets. */
const readNamedVariables = async (paths: string[]) => {
  const sources = await Promise.all(paths.map((path) => readFile(path, 'utf8')))
  const names = sources.flatMap((source) => [
    ...Array.from(source.matchAll(/\benv\??\.([\w$]+)/g), ([, name]) => name),
    ...Array.from(source.matchAll(/\benv(?:\?\.)?\[\s*['"`]([\w$]+)/g), ([, name]) => name),
    // Matches `const { CI, NODE_ENV: mode = 'test' } = process.env`.
    ...Array.from(source.matchAll(/\{([^{}]*)\}\s*=\s*(?:[\w$]+\.)*env\b/g), ([, names]) =>
      names.split(',').map((name) => name.trim().replace(/[^\w$].*$/s, '')),
    ).flat(),
  ])
  return Object.fromEntries(names.map((name) => [name, process.env[name]]))
}

// Finding large functions takes about a second. That only pays off for modules like TypeScript, of
// which a linter runs a small part. A lower limit made linting slower, for the same memory.
const LARGE_MODULE = 4_000_000
const LARGE_FUNCTION = 7_000

/**
 * Bundles a module for Biome's JavaScript engine.
 *
 * Returns the Node.js modules that each bundled package imports and that mostly do not work. Their
 * functions throw when called.
 */
export const bundlePlugin = async ({
  contents,
  resolveDir,
  outfile,
  root = '.',
  coreRules,
  reads = new Map(),
  plugins = [],
}: BundleOptions) => {
  const stdin = { contents, resolveDir }
  const outputDirectory = dirname(resolve(outfile))
  const projectModules = await findProjectModules(stdin)
  const unavailable = new Map<string, Set<string>>()
  const { metafile, outputFiles } = await build({
    bundle: true,
    // Biome's engine has no `document`. Packages list the files for workers before those for browsers.
    conditions: ['worker', 'module'],
    define: {
      ...MODULE_LOCATION,
      ESLINT_ENV: JSON.stringify(await readNamedVariables(projectModules.map(({ path }) => path))),
      ESLINT_READS: JSON.stringify(
        Object.fromEntries(
          [...reads].map(([path, read]) => [
            relative(outputDirectory, path).replaceAll('\\', '/'),
            read,
          ]),
        ),
      ),
      ESLINT_ROOT: JSON.stringify(root),
      'process.env.NODE_ENV': '"production"',
      'require.resolve': RESOLVE_FUNCTION,
    },
    external: ['@biomejs/runtime/plugin'],
    format: 'esm',
    inject: ['biome-plugin-eslint:globals'],
    metafile: true,
    // To keep comments, esbuild writes `({ a: (a) } = b)`, whose inner parentheses are a syntax error
    // in Biome's JavaScript engine.
    minifyWhitespace: true,
    outfile,
    platform: 'browser',
    plugins: [
      ...plugins,
      esModules(projectModules, outputDirectory),
      nodeModules((importer, id) => {
        const path = toSourcePath(importer)
        unavailable.set(path, (unavailable.get(path) ?? new Set()).add(id))
      }),
      babelInsteadOfHermes,
      unminifiedEsquery,
      universalEslint,
      scopesForComponentParsers,
      missingPackages,
      onlyCoreRules(coreRules),
      coreRulesForPlugins,
      shallowRecursion,
      moduleLocations(outputDirectory),
      largeJson,
      globals,
    ],
    stdin,
    // Makes regular expression literals with the `v` flag use the patched `RegExp`.
    supported: { 'regexp-set-notation': false },
    write: false,
  })
  const text = removeTypeChecker(outputFiles[0].text)
  const hasLargeModule = Object.values(metafile.outputs)
    .flatMap(({ inputs }) => Object.values(inputs))
    .some(({ bytesInOutput }) => bytesInOutput > LARGE_MODULE)
  await mkdir(dirname(outfile), { recursive: true })
  await writeFile(outfile, hasLargeModule ? makeLargeFunctionsLazy(text, LARGE_FUNCTION) : text)
  return Object.fromEntries([...unavailable].map(([name, ids]) => [name, [...ids].sort()]))
}
