const fail = (message: unknown, fallback: string) => {
  throw message instanceof Error ? message : new Error(String(message ?? fallback))
}

export const ok = (value: unknown, message?: unknown) => {
  if (!value) fail(message, 'The expression evaluated to a falsy value.')
}

export const equal = (actual: unknown, expected: unknown, message?: unknown) => {
  // biome-ignore lint/suspicious/noDoubleEquals: `assert.equal()` compares loosely.
  if (actual != expected) fail(message, `${String(actual)} == ${String(expected)}`)
}

export const strictEqual = (actual: unknown, expected: unknown, message?: unknown) => {
  if (!Object.is(actual, expected)) fail(message, `${String(actual)} === ${String(expected)}`)
}

export default ok
