import { compare } from 'unicode-collation'

// The other languages sort some characters differently, which needs data that is not in the bundle.
const defaultOrderLocale = /^(?:de|en|ga|id|it|ms|nl|pt|sw|zu)(?:-[a-z]{2})?$|^fr(?:-fr)?$/i

const strengths = new Map([
  ['base', 'primary'],
  ['accent', 'secondary'],
  ['variant', 'tertiary'],
] as const)

const supportedOptions: Record<string, unknown[]> = {
  caseFirst: ['false'],
  collation: ['default'],
  ignorePunctuation: [false],
  localeMatcher: ['best fit', 'lookup'],
  numeric: [false, true],
  sensitivity: [...strengths.keys()],
  usage: ['sort'],
}

/**
 * Writes each number after its length, so that comparing the digits compares the values.
 *
 * @example
 * prefixNumbersWithLength('a10') // => 'a210'
 */
const prefixNumbersWithLength = (text: string) => {
  if (/(?!\d)\p{N}/u.test(text)) {
    throw new Error(`Comparing the numbers in ${text} is not available in Biome plugins.`)
  }
  return text.replace(/\d+/g, (digits) => {
    const value = digits.replace(/^0+/, '')
    // Repeating the 9 keeps longer numbers after shorter ones without a limit on the length.
    return '9'.repeat(Math.floor(value.length / 9)) + (value.length % 9) + value
  })
}

/**
 * Creates the part of an `Intl.Collator` that compares strings. Throws for languages and options
 * that would give another order than in Node.js.
 *
 * @example
 * createCollator('en', { numeric: true }).compare('a2', 'a10') // => -1
 */
export const createCollator = (
  locales: string | string[] = [],
  options: Intl.CollatorOptions = {},
) => {
  const [locale = 'en'] = [locales].flat()
  if (!defaultOrderLocale.test(locale)) {
    throw new Error(`The order of the locale ${locale} is not available in Biome plugins.`)
  }
  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && supportedOptions[name]?.includes(value) === false) {
      throw new Error(`The collator option ${name}: ${value} is not available in Biome plugins.`)
    }
  }
  const { numeric = false, sensitivity = 'variant' } = options
  const strength = strengths.get(sensitivity as 'variant')
  const prepare = numeric ? prefixNumbersWithLength : String
  return {
    compare: (a: string, b: string) =>
      compare(prepare(String(a)), prepare(String(b)), { strength }),
  }
}
