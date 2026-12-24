const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value instanceof Object && Object.getPrototypeOf(value) === Object.prototype

const cloneValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]))
}

const toHex = (code: number, width: number) => code.toString(16).toUpperCase().padStart(width, '0')

const escapeCharacter = (character: string) => {
  const code = character.charCodeAt(0)
  return code < 256 ? `%${toHex(code, 2)}` : `%u${toHex(code, 4)}`
}

const ignore = () => {}

const defineMissing = (target: object, shims: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(shims)) {
    if (!(name in target)) {
      Object.defineProperty(target, name, { configurable: true, value, writable: true })
    }
  }
}

// Biome's JavaScript engine lacks these features, which ESLint and its dependencies expect.
defineMissing(globalThis, {
  // ESLint only needs `instanceof URL`.
  URL: class {
    constructor() {
      throw new Error('URL is not available in Biome plugins.')
    }
  },
  console: { debug: ignore, error: ignore, info: ignore, log: ignore, warn: ignore },
  escape: (text: string) => String(text).replace(/[^\w@*+\-./]/g, escapeCharacter),
  // ESLint only clones rule options.
  structuredClone: cloneValue,
  unescape: (text: string) =>
    String(text).replace(/%u([\da-f]{4})|%([\da-f]{2})/gi, (_, unicode, byte) =>
      String.fromCharCode(Number.parseInt(unicode ?? byte, 16)),
    ),
})

defineMissing(Error, { captureStackTrace: ignore })

defineMissing(String.prototype, {
  substr(this: string, start: number, length?: number) {
    const rest = this.slice(start)
    return length === undefined ? rest : rest.slice(0, Math.max(length, 0))
  },
  trimLeft: String.prototype.trimStart,
  trimRight: String.prototype.trimEnd,
})
