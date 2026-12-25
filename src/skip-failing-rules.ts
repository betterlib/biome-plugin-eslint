type RuleFilter = (rule: { ruleId: string }) => boolean

const getRuleId = (error: unknown) =>
  error instanceof Error && 'ruleId' in error && typeof error.ruleId === 'string'
    ? error.ruleId
    : undefined

/**
 * Calls `verify` again without the rules that throw, until the others finish.
 *
 * Throws the error if no rule can be blamed for it. `verify` must pass `ruleFilter` to ESLint.
 */
export const skipFailingRules = <Messages>(verify: (ruleFilter: RuleFilter) => Messages) => {
  const failures = new Map<string, unknown>()
  while (true) {
    const requested: string[] = []
    try {
      const messages = verify(({ ruleId }) => {
        requested.push(ruleId)
        return !failures.has(ruleId)
      })
      return { failures, messages }
    } catch (error) {
      // ESLint names the rule only if a visitor threw. It calls `create()` right after the filter, so
      // otherwise the last requested rule threw, unless that rule was already skipped.
      const ruleId = getRuleId(error) ?? requested.at(-1)
      if (ruleId === undefined || failures.has(ruleId)) throw error
      failures.set(ruleId, error)
    }
  }
}
