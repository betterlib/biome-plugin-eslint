import type { ESLint, Linter, Rule } from 'eslint'
import { setRunningRule } from './shims/unavailable'

// Copies the descriptors, because some plugins only load a rule when its getter is called.
const copyWith = <Value extends object>(value: Value, changes: Partial<Value>): Value =>
  Object.defineProperties(Object.create(Object.getPrototypeOf(value)), {
    ...Object.getOwnPropertyDescriptors(value),
    ...Object.getOwnPropertyDescriptors(changes),
  })

let failures = new Map<string, unknown>()

/** Returns the rules that threw since the last call, and forgets them. */
export const takeFailures = () => {
  const taken = failures
  failures = new Map()
  return taken
}

// Catches errors, so that ESLint continues and one run finds every rule that fails.
const runRule = <Result>(ruleId: string, run: () => Result) => {
  if (failures.has(ruleId)) return undefined
  setRunningRule(ruleId)
  try {
    return run()
  } catch (error) {
    failures.set(ruleId, error)
    return undefined
  }
}

const trackRule = (ruleId: string, rule: Rule.RuleModule) =>
  copyWith(rule, {
    create: (context) => {
      const listeners = Object.entries(runRule(ruleId, () => rule.create(context)) ?? {})
      return Object.fromEntries(
        listeners.map(([selector, listener]) => [
          selector,
          typeof listener === 'function'
            ? (...args: unknown[]) =>
                runRule(ruleId, () => Reflect.apply(listener, undefined, args))
            : listener,
        ]),
      )
    },
  })

// ESLint validates the options of every rule in the config, even if a filter leaves the rule out.
const disabledRule: Rule.RuleModule = { meta: { schema: false }, create: () => ({}) }

/**
 * Records which rule of a plugin runs and which rules throw. The messages of a run in which a rule
 * threw are not reliable, because plugins may run several rules in the listeners of one of them.
 *
 * Replaces `disabledRules` with rules that do nothing.
 */
export const trackRules = (
  configs: Linter.Config[],
  disabledRules: string[] = [],
): Linter.Config[] => {
  const disabled = new Set(disabledRules)
  const ruleIds = new Set(configs.flatMap(({ rules }) => Object.keys(rules ?? {})))
  // ESLint rejects configs that define a plugin name with different objects.
  const trackedPlugins = new Map<string, Map<ESLint.Plugin, ESLint.Plugin>>()
  const trackPlugin = (namespace: string, plugin: ESLint.Plugin) => {
    const tracked = trackedPlugins.get(namespace) ?? new Map<ESLint.Plugin, ESLint.Plugin>()
    trackedPlugins.set(namespace, tracked)
    const existing = tracked.get(plugin)
    if (existing) return existing
    const rules = plugin.rules ?? {}
    const names = Object.keys(rules).filter((name) => ruleIds.has(`${namespace}/${name}`))
    const replaceRule = (name: string) => {
      const ruleId = `${namespace}/${name}`
      return disabled.has(ruleId) ? disabledRule : trackRule(ruleId, rules[name])
    }
    const copy = copyWith(plugin, {
      rules: copyWith(rules, Object.fromEntries(names.map((name) => [name, replaceRule(name)]))),
    })
    tracked.set(plugin, copy)
    return copy
  }
  return configs.map((config) =>
    config.plugins
      ? {
          ...config,
          plugins: Object.fromEntries(
            Object.entries(config.plugins).map(([namespace, plugin]) => [
              namespace,
              trackPlugin(namespace, plugin),
            ]),
          ),
        }
      : config,
  )
}
