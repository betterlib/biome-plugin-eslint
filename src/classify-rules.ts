import type { Linter } from 'eslint'

const isEnabled = (entry: Linter.RuleEntry | undefined) => {
  const severity = Array.isArray(entry) ? entry[0] : entry
  return severity !== undefined && severity !== 'off' && severity !== 0
}

const collectTypeAwareRules = (config: Linter.Config[]) =>
  new Set(
    config.flatMap(({ plugins = {} }) =>
      Object.entries(plugins).flatMap(([namespace, { rules = {} }]) =>
        Object.entries(rules)
          .filter(([, rule]) => {
            // Set by typescript-eslint and plugins built with its utilities.
            const docs = rule.meta?.docs ?? {}
            return 'requiresTypeChecking' in docs && Boolean(docs.requiresTypeChecking)
          })
          .map(([name]) => `${namespace}/${name}`),
      ),
    ),
  )

// Biome also passes the scripts inside the files of these frameworks to plugins.
const SCRIPT_EXTENSIONS = /^(?:[cm]?[jt]s|[jt]sx|astro|mdx|svelte|vue)$/

// Processors give the code blocks of `a.md` names like `a.md/0.js`, but Biome does not run them.
const isInsideOtherFile = (pattern: string) =>
  pattern
    .split('/')
    .slice(0, -1)
    .some((segment) => /^\*\.\w+$/.test(segment))

const canMatchScript = (pattern: string) => {
  if (pattern.startsWith('!')) return true
  if (isInsideOtherFile(pattern)) return false
  const [, extension, extensions] = /\.(?:(\w+)|\{([\w,]+)\})$/.exec(pattern) ?? []
  const names = extensions?.split(',') ?? (extension ? [extension] : [])
  return names.length === 0 || names.some((name) => SCRIPT_EXTENSIONS.test(name))
}

const appliesToScripts = ({ files, language }: Linter.Config) =>
  (language === undefined || language === 'js/js') &&
  (files === undefined ||
    files.some((patterns) =>
      [patterns].flat().every((pattern) => typeof pattern !== 'string' || canMatchScript(pattern)),
    ))

/** Lists the rules that any object of a flat config enables. */
export const listEnabledRules = (config: Linter.Config[]) =>
  [
    ...new Set(
      config.flatMap(({ rules = {} }) =>
        Object.entries(rules)
          .filter(([, entry]) => isEnabled(entry))
          .map(([id]) => id),
      ),
    ),
  ].sort()

/**
 * Splits the rules that a flat config enables by whether ESLint should run them inside Biome.
 * `biomeEquivalents` maps ESLint rules to the Biome rules that replace them.
 */
export const classifyRules = (config: Linter.Config[], biomeEquivalents: Map<string, string>) => {
  const ids = listEnabledRules(config.filter(appliesToScripts))
  const typeAware = collectTypeAwareRules(config)

  return {
    /** Rules that ESLint runs. */
    rules: ids.filter((id) => !biomeEquivalents.has(id) && !typeAware.has(id)),
    /** Rules left to Biome, with the name of the Biome rule. */
    biomeRules: Object.fromEntries(
      ids.flatMap((id) => {
        const biomeRule = biomeEquivalents.get(id)
        return biomeRule ? [[id, biomeRule]] : []
      }),
    ),
    /** Rules that cannot run because Biome has no type information for plugins. */
    typeAwareRules: ids.filter((id) => !biomeEquivalents.has(id) && typeAware.has(id)),
    /** Rules that only apply to files that Biome does not pass to plugins, such as JSON or CSS. */
    otherFileRules: listEnabledRules(config).filter((id) => !ids.includes(id)),
  }
}
