import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'esbuild'
import type { Linter, Rule } from 'eslint'
import { toSourcePath } from './es-modules'
import { getRuntimePath } from './runtime-path'

const { cache } = createRequire(import.meta.url)

// The exports of an ES module are not an instance of `Object`.
const isObject = (value: unknown): value is object =>
  value !== null && (typeof value === 'object' || typeof value === 'function')

const getValues = (value: object) =>
  Object.entries(value)
    .filter(([name]) => name !== '__esModule')
    .map(([, child]) => child as unknown)

/** Returns the code of a rule that asks to rebuild the plugin when a comment enables it. */
export const createOmittedRule = (meta: Rule.RuleMetaData = {}) => {
  // Plugins read these when they load, for example to put their recommended config together.
  const { deprecated, docs, fixable, hasSuggestions, type } = meta
  const kept = JSON.stringify({ deprecated, docs, fixable, hasSuggestions, type })
  return `{
    meta: { ...${kept}, schema: false },
    create: (context) => ({
      Program: (node) => context.report({
        node,
        message: "This rule is not in the Biome plugin. Enable it in the ESLint config and rebuild.",
      }),
    }),
  }`
}

const collectDisabledRules = (config: Linter.Config[], enabledRules: string[]) => {
  const enabled = new Set(enabledRules)
  const rules = config.flatMap(({ plugins = {} }) =>
    Object.entries(plugins).flatMap(([namespace, plugin]) =>
      Object.entries(plugin.rules ?? {}).map(([name, rule]) => ({
        isEnabled: enabled.has(`${namespace}/${name}`),
        rule: rule as unknown,
      })),
    ),
  )
  // The same rule can have several names.
  const kept = new Set(rules.filter(({ isEnabled }) => isEnabled).map(({ rule }) => rule))
  return new Set(rules.map(({ rule }) => rule).filter((rule) => isObject(rule) && !kept.has(rule)))
}

// A plugin contains its rules in `rules`, which can be part of a default export.
const findRules = (value: unknown, rules: Set<unknown>, depth = 3): unknown[] => {
  if (rules.has(value)) return [value]
  if (depth === 0 || !isObject(value)) return []
  return getValues(value).flatMap((child) => findRules(child, rules, depth - 1))
}

type Module = { exports: unknown; isEsModule: boolean; rules: Set<unknown> }

// Loading the replacements for Node.js features here would change the globals of this process.
const ownDirectory = dirname(getRuntimePath('runtime'))

/**
 * Replaces the modules of plugin rules that the config does not enable.
 *
 * This compares the modules that Node.js loaded for the config with the rules in the config. It
 * only replaces a module if all its exports are disabled rules, and only for modules that list the
 * rule in their own exports. An enabled rule that extends a disabled one still gets the original.
 * Plugins that are published as a single file, or that wrap their rules, stay complete.
 */
export const omitDisabledRules = (config: Linter.Config[], enabledRules: string[]): Plugin => {
  const disabledRules = collectDisabledRules(config, enabledRules)
  const modules = new Map<string, Promise<Module | undefined>>()

  const loadExports = async (path: string, isEsModule: boolean) => {
    const commonJs = cache[path]
    if (commonJs) return { exports: commonJs.exports as unknown, isEsModule: false }
    if (!isEsModule || path.startsWith(ownDirectory)) return undefined
    try {
      return { exports: (await import(pathToFileURL(path).href)) as unknown, isEsModule }
    } catch {
      // Node.js did not need this module for the config, so it says nothing about the rules.
      return undefined
    }
  }
  const loadModule = async (path: string, isEsModule: boolean) => {
    const loaded = await loadExports(path, isEsModule)
    return loaded && { ...loaded, rules: new Set(findRules(loaded.exports, disabledRules)) }
  }
  const getModule = (path: string, isEsModule: boolean) => {
    const found = modules.get(path) ?? loadModule(path, isEsModule)
    modules.set(path, found)
    return found
  }

  const plugin: Plugin = {
    name: 'omit-disabled-rules',
    setup: ({ onLoad, onResolve, resolve }) => {
      if (disabledRules.size === 0) return
      onResolve({ filter: /^\.{1,2}\// }, async ({ path, ...options }) => {
        // Another plugin that resolves the same path again would otherwise call this without end.
        if (options.pluginData) return undefined
        const { importer, kind, namespace, resolveDir } = options
        const isEsModule = kind === 'import-statement'
        const parent = await getModule(toSourcePath(importer), isEsModule)
        if (!parent || parent.rules.size === 0) return undefined
        const result = await resolve(path, {
          importer,
          kind,
          namespace,
          pluginData: plugin,
          resolveDir,
        })
        if (result.errors.length > 0 || result.namespace !== 'file') return undefined
        const target = await getModule(toSourcePath(result.path), isEsModule)
        if (!target || !isObject(target.exports)) return undefined
        const { exports } = target
        const rules = disabledRules.has(exports) ? [exports] : getValues(exports)
        const isOmitted = rules.length > 0 && rules.every((rule) => parent.rules.has(rule))
        return isOmitted
          ? { namespace: 'omitted-rule', path: result.path, pluginData: target }
          : undefined
      })
      onLoad({ filter: /.*/, namespace: 'omitted-rule' }, ({ path, pluginData }) => {
        const { exports, isEsModule } = pluginData as { exports: object; isEsModule: boolean }
        const toRule = (rule: unknown) => createOmittedRule((rule as Rule.RuleModule).meta)
        const resolveDir = dirname(path)
        if (disabledRules.has(exports)) {
          return { contents: `module.exports = ${toRule(exports)}`, resolveDir }
        }
        const names = Object.keys(exports).filter((name) => name !== '__esModule')
        const rules = names.map((name) => toRule(Reflect.get(exports, name)))
        const contents = isEsModule
          ? [
              ...rules.map((rule, index) => `const rule${index} = ${rule}`),
              `export { ${names.map((name, index) => `rule${index} as ${JSON.stringify(name)}`).join(', ')} }`,
            ]
          : [
              ...('__esModule' in exports
                ? ['Object.defineProperty(exports, "__esModule", { value: true })']
                : []),
              ...rules.map((rule, index) => `exports[${JSON.stringify(names[index])}] = ${rule}`),
            ]
        return { contents: contents.join('\n'), resolveDir }
      })
    },
  }
  return plugin
}
