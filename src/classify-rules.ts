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
  const ids = listEnabledRules(config)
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
  }
}
