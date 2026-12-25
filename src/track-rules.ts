import type { ESLint, Linter, Rule } from 'eslint'
import { setRunningRule } from './shims/unavailable'

// Copies the descriptors, because some plugins only load a rule when its getter is called.
const copyWith = <Value extends object>(value: Value, changes: Partial<Value>): Value =>
  Object.defineProperties(Object.create(Object.getPrototypeOf(value)), {
    ...Object.getOwnPropertyDescriptors(value),
    ...Object.getOwnPropertyDescriptors(changes),
  })

const trackRule = (ruleId: string, rule: Rule.RuleModule) =>
  copyWith(rule, {
    create: (context) => {
      setRunningRule(ruleId)
      const listeners = Object.entries(rule.create(context) ?? {})
      return Object.fromEntries(
        listeners.map(([selector, listener]) => [
          selector,
          typeof listener === 'function'
            ? (...args: unknown[]) => {
                setRunningRule(ruleId)
                return Reflect.apply(listener, undefined, args)
              }
            : listener,
        ]),
      )
    },
  })

/** Records which rule of a plugin runs, so that a feature it lacks can be blamed on it. */
export const trackRules = (configs: Linter.Config[]): Linter.Config[] => {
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
    const copy = copyWith(plugin, {
      rules: copyWith(
        rules,
        Object.fromEntries(
          names.map((name) => [name, trackRule(`${namespace}/${name}`, rules[name])]),
        ),
      ),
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
