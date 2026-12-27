const RULE_FAILURE = /^Rule "([^"]+)" failed: (?:Error while loading rule '[^']+': )?(.*)/
const RULE_LIMITATION = /^Rule "([^"]+)" may miss problems or report wrong ones: (.*)/
const UNAVAILABLE = / is not available in Biome plugins\.$/
const RULE_ID = / \(((?:@?[\w-]+\/)+[\w-]+)(?: at \d+:\d+)?\)$/

/**
 * Converts a position of ESLint, which counts UTF-16 units, to that of Biome, which counts characters.
 * Biome cannot report a problem outside the file.
 */
export const toBiomePosition = (source, line, column) => {
  const start = Math.max(line ?? 1, 1)
  const before = (source?.split(/\r\n|[\n\r\u2028\u2029]/)[start - 1] ?? '').slice(
    0,
    Math.max(column ?? 1, 1) - 1,
  )
  return `${start}:${[...before].length + 1}`
}

const byFile = ({ path, message }) => `${path} ${message}`

const groupBy = (items, getKey) => {
  const groups = new Map()
  for (const item of items) {
    const key = getKey(item)
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  return groups
}

/**
 * Splits the diagnostics of Biome into those of rules, rules that failed or lacked a feature, and
 * files that failed.
 *
 * A message without a rule means that the file failed, unless Node.js reported it too.
 */
export const parseBiomeDiagnostics = (diagnostics, expected = []) => {
  const general = new Set(expected.filter(({ ruleId }) => !ruleId).map(byFile))
  const messages = []
  const ruleErrors = new Map()
  const ruleLimitations = new Map()
  const fileErrors = new Map()
  for (const { path, start, message } of diagnostics) {
    const [, failedRule, reason] = RULE_FAILURE.exec(message) ?? []
    const [, limitedRule, limitation] = RULE_LIMITATION.exec(message) ?? []
    const [suffix, ruleId] = RULE_ID.exec(message) ?? []
    if (failedRule) ruleErrors.set(failedRule, reason)
    else if (limitedRule) ruleLimitations.set(limitedRule, limitation)
    else if (ruleId)
      messages.push({ path, start, ruleId, message: message.slice(0, -suffix.length) })
    else if (!general.has(byFile({ path, message }))) fileErrors.set(path, message.split('\n')[0])
  }
  return { messages, ruleErrors, ruleLimitations, fileErrors }
}

const countMissing = (messages, others, getKey) => {
  const remaining = groupBy(others, getKey)
  return messages.filter((message) => !remaining.get(getKey(message))?.pop()).length
}

const byPosition = ({ path, start, message }) => `${path}:${start} ${message}`
const byPlace = ({ path, start }) => `${path}:${start}`

const hasSame = (getKey, expected, actual) =>
  expected.length === actual.length && countMissing(expected, actual, getKey) === 0

const describeDifference = (expected, actual) => {
  if (hasSame(byPlace, expected, actual)) return 'Other message'
  const missing = countMissing(expected, actual, byFile)
  const extra = countMissing(actual, expected, byFile)
  if (missing && extra) return 'Missing and additional diagnostics'
  return missing ? 'Missing diagnostics' : 'Additional diagnostics'
}

/**
 * Compares the diagnostics of each rule. Files that failed as a whole in Biome are left out, because
 * they say nothing about a single rule.
 *
 * @example
 * compareRules({ rules: ['a/b'], expected: [], biome: parseBiomeDiagnostics([]) })
 * // => [{ ruleId: 'a/b', status: 'unverified' }]
 */
export const compareRules = ({ rules, expected, biome }) => {
  const isComparable = ({ path }) => !biome.fileErrors.has(path)
  const expectedByRule = groupBy(expected.filter(isComparable), ({ ruleId }) => ruleId)
  const actualByRule = groupBy(biome.messages.filter(isComparable), ({ ruleId }) => ruleId)
  return rules.map((ruleId) => {
    const expectedMessages = expectedByRule.get(ruleId) ?? []
    const actualMessages = actualByRule.get(ruleId) ?? []
    const error = biome.ruleErrors.get(ruleId)
    const limitation = biome.ruleLimitations.get(ruleId)
    if (error !== undefined) {
      return { ruleId, status: UNAVAILABLE.test(error) ? 'unavailable' : 'different', cause: error }
    }
    if (expectedMessages.length > 0) {
      if (hasSame(byPosition, expectedMessages, actualMessages)) return { ruleId, status: 'same' }
      if (hasSame(byFile, expectedMessages, actualMessages)) return { ruleId, status: 'moved' }
    }
    if (limitation) return { ruleId, status: 'unavailable', cause: limitation }
    if (expectedMessages.length + actualMessages.length === 0)
      return { ruleId, status: 'unverified' }
    return {
      ruleId,
      status: 'different',
      cause: describeDifference(expectedMessages, actualMessages),
    }
  })
}
