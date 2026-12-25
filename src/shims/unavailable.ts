/**
 * Creates the error for a feature that Biome plugins do not have.
 *
 * Some rules report the stack of an error. In Biome's engine it lacks the message and only lists
 * positions in the bundle, so this replaces it with the message.
 */
export const createUnavailableError = (feature: string) => {
  const error = new Error(`${feature} is not available in Biome plugins.`)
  error.stack = String(error)
  return error
}
