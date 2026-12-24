import type { Linter } from 'eslint'
import biomeRules from './biome-rules.json' with { type: 'json' }

const biomeEquivalents = new Map(Object.entries(biomeRules))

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

/** Splits the rules that a flat config enables by whether ESLint should run them inside Biome. */
export const classifyRules = (config: Linter.Config[], { keepBiomeRules = false } = {}) => {
  const enabled = new Set(
    config.flatMap(({ rules = {} }) =>
      Object.entries(rules)
        .filter(([, entry]) => isEnabled(entry))
        .map(([id]) => id),
    ),
  )
  const typeAware = collectTypeAwareRules(config)
  const biomeRuleOf = (id: string) => (keepBiomeRules ? undefined : biomeEquivalents.get(id))
  const ids = [...enabled].sort()

  return {
    /** Rules that ESLint runs. */
    rules: ids.filter((id) => !biomeRuleOf(id) && !typeAware.has(id)),
    /** Rules left to Biome, with the name of the Biome rule. */
    biomeRules: Object.fromEntries(
      ids.flatMap((id) => {
        const biomeRule = biomeRuleOf(id)
        return biomeRule ? [[id, biomeRule]] : []
      }),
    ),
    /** Rules that cannot run because Biome has no type information for plugins. */
    typeAwareRules: ids.filter((id) => !biomeRuleOf(id) && typeAware.has(id)),
  }
}
