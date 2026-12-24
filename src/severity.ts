/**
 * Converts an ESLint message severity to the severity Biome expects in `registerDiagnostic()`.
 *
 * @example
 * toBiomeSeverity(2) // => 'error'
 */
export const toBiomeSeverity = (severity: 1 | 2) => (severity === 2 ? 'error' : 'warning')
