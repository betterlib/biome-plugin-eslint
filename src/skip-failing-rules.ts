import { takeUnavailableFeatures } from './shims/unavailable'
import { takeFailures } from './track-rules'

type RuleFilter = (rule: { ruleId: string }) => boolean

const getRuleId = (error: unknown) =>
  error instanceof Error && 'ruleId' in error && typeof error.ruleId === 'string'
    ? error.ruleId
    : undefined

/**
 * Calls `verify` again without the rules that throw, until the others finish.
 *
 * `limitations` contains the rules that finished after they caught the error of an unavailable
 * feature, so their messages may be incomplete or wrong.
 *
 * Throws the error if no rule can be blamed for it. `verify` must pass `ruleFilter` to ESLint.
 */
export const skipFailingRules = <Messages>(verify: (ruleFilter: RuleFilter) => Messages) => {
  const failures = new Map<string, unknown>()
  const limitations = new Map<string, Error>()
  // Returns whether any rule threw without stopping ESLint.
  const collectRules = () => {
    const thrown = takeFailures()
    for (const [ruleId, error] of thrown) failures.set(ruleId, error)
    for (const [ruleId, error] of takeUnavailableFeatures()) limitations.set(ruleId, error)
    for (const ruleId of failures.keys()) limitations.delete(ruleId)
    return thrown.size > 0
  }
  while (true) {
    const requested: string[] = []
    try {
      const messages = verify(({ ruleId }) => {
        requested.push(ruleId)
        return !failures.has(ruleId)
      })
      if (!collectRules()) return { failures, limitations, messages }
    } catch (error) {
      if (collectRules()) continue
      // ESLint names the rule only if a visitor threw. It calls `create()` right after the filter, so
      // otherwise the last requested rule threw, unless that rule was already skipped.
      const ruleId = getRuleId(error) ?? requested.at(-1)
      if (ruleId === undefined || failures.has(ruleId)) throw error
      failures.set(ruleId, error)
      limitations.delete(ruleId)
    }
  }
}
