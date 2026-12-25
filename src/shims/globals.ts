import { Segmenter } from 'unicode-segmenter/intl-adapter'
import { breaksLazyGetters, definePropertyKeepingGetters } from './define-property'
import { formatList } from './list-format'
import process from './process'
import { PatchedRegExp } from './regexp'
import { Utf8Decoder, Utf8Encoder } from './text-encoding'
import { createUnavailableError } from './unavailable'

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

const unavailable = (name: string) => () => {
  throw createUnavailableError(name)
}

const defineMissing = (target: object, shims: Record<string, unknown>) => {
  for (const [name, value] of Object.entries(shims)) {
    if (!(name in target)) {
      Object.defineProperty(target, name, { configurable: true, value, writable: true })
    }
  }
}

// Biome's JavaScript engine lacks these features, which ESLint and its dependencies expect.
defineMissing(globalThis, {
  Intl: {
    ListFormat: class {
      format: (items: Iterable<string>) => string
      constructor(locales?: string | string[], options?: Intl.ListFormatOptions) {
        this.format = (items) => formatList(items, locales, options)
      }
    },
    Segmenter,
  },
  TextDecoder: Utf8Decoder,
  TextEncoder: Utf8Encoder,
  clearInterval: ignore,
  clearTimeout: ignore,
  console: { debug: ignore, error: ignore, info: ignore, log: ignore, warn: ignore },
  escape: (text: string) => String(text).replace(/[^\w@*+\-./]/g, escapeCharacter),
  process,
  // Some packages keep a reference to the timers when they load.
  setInterval: unavailable('setInterval'),
  setTimeout: unavailable('setTimeout'),
  // ESLint only clones rule options.
  structuredClone: cloneValue,
  unescape: (text: string) =>
    String(text).replace(/%u([\da-f]{4})|%([\da-f]{2})/gi, (_, unicode, byte) =>
      String.fromCharCode(Number.parseInt(unicode ?? byte, 16)),
    ),
})

globalThis.RegExp = PatchedRegExp

if (breaksLazyGetters()) Object.defineProperty = definePropertyKeepingGetters

defineMissing(Error, {
  // The engine has no call sites, but callers of `prepareStackTrace` expect an array of them.
  captureStackTrace: (target: Error) => {
    const { stack } = new Error()
    Object.defineProperty(target, 'stack', {
      configurable: true,
      value: Error.prepareStackTrace ? Error.prepareStackTrace(target, []) : stack,
      writable: true,
    })
  },
})

defineMissing(String.prototype, {
  substr(this: string, start: number, length?: number) {
    const rest = this.slice(start)
    return length === undefined ? rest : rest.slice(0, Math.max(length, 0))
  },
  trimLeft: String.prototype.trimStart,
  trimRight: String.prototype.trimEnd,
})
