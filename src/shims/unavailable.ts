let runningRule: string | undefined
let failures = new Map<string, Error>()

/** Makes the errors that follow count as failures of this rule. */
export const setRunningRule = (ruleId: string) => {
  runningRule = ruleId
}

/** Returns the rules that used an unavailable feature since the last call, and forgets them. */
export const takeUnavailableFeatures = () => {
  const taken = failures
  failures = new Map()
  runningRule = undefined
  return taken
}

/**
 * Creates the error for a feature that Biome plugins do not have, and records which rule caused it.
 * Rules may catch the error and then report nothing or something wrong.
 *
 * Some rules report the stack of an error. In Biome's engine it lacks the message and only lists
 * positions in the bundle, so this replaces it with the message.
 */
export const createUnavailableError = (feature: string) => {
  const error = new Error(`${feature} is not available in Biome plugins.`)
  error.stack = String(error)
  // Rules often try alternatives first, so the last feature tells best what is missing.
  if (runningRule !== undefined) failures.set(runningRule, error)
  return error
}
