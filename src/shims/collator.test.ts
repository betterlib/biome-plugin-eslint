import { expect, it } from 'vitest'
import { createCollator } from './collator'

const words = [
  ...Array.from({ length: 0x250 - 0x20 }, (_, index) => String.fromCharCode(index + 0x20)),
  ...[
    '',
    '0',
    '00',
    '01',
    '1',
    '10',
    '2',
    '9',
    '99',
    '123456789',
    '1234567890',
    '1234567890123456789',
  ],
  ...['a1', 'a01b', 'a2', 'a10', 'a-10', 'A2', 'á10', '10a', '9a', 'a1b2', 'a1b10'],
  ...[
    'fooBar',
    'foobar',
    'foo-bar',
    'foo_bar',
    'foo bar',
    './b',
    '../a',
    '@a/b',
    'cote',
    'côte',
    'coté',
  ],
  ...['あ', 'ア', 'か', 'が', '一', '漢字', '한글', 'я', 'Ω'],
]

it.each<[string, Intl.CollatorOptions]>([
  ['en', {}],
  ['en-US', { numeric: true }],
  ['en', { sensitivity: 'accent' }],
  ['en', { numeric: true, sensitivity: 'base' }],
  ['de', {}],
  ['fr-FR', {}],
  ['pt-BR', {}],
])('compares strings like Intl.Collator for %s with %o', (locale, options) => {
  const expected = new Intl.Collator(locale, options)
  const actual = createCollator(locale, options)
  const comparable = options.numeric ? words.filter((word) => !/[²³¹¼½¾]/.test(word)) : words
  const differences = comparable.flatMap((a) =>
    comparable
      .filter((b) => Math.sign(actual.compare(a, b)) !== Math.sign(expected.compare(a, b)))
      .map((b) => [a, b]),
  )

  expect(differences).toEqual([])
})

it.each<[string, Intl.CollatorOptions]>([
  ['ja', {}],
  ['fr-CA', {}],
  ['en-u-kn-true', {}],
  ['en', { caseFirst: 'upper' }],
  ['en', { ignorePunctuation: true }],
  ['en', { sensitivity: 'case' }],
])('fails for %s with %o, which has another order', (locale, options) => {
  expect(() => createCollator(locale, options)).toThrow('is not available in Biome plugins.')
})

it('fails for the value of a number that is not written with the digits 0 to 9', () => {
  expect(() => createCollator('en', { numeric: true }).compare('½', '1')).toThrow('½')
})
