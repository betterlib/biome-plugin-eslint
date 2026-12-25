import { expect, it } from 'vitest'
import { escapeClassPunctuation } from './regexp'

it.each([
  ['[!.?]$', String.raw`[\!\.\?]$`],
  ['a.b*[^,;]+', String.raw`a.b*[^\,\;]+`],
  [String.raw`[\p{L}--[a-z.:]]?.`, String.raw`[\p{L}--[a-z\.\:]]?.`],
  [String.raw`[\^,;][$^]`, String.raw`[\^\,\;][\$\^]`],
  ['[!#$%&*+,.:;<=>?@`~]', String.raw`[\!\#\$\%\&\*\+\,\.\:\;\<\=\>\?\@\`\~]`],
  [String.raw`\[.*[\].*]`, String.raw`\[.*[\]\.\*]`],
])('escapes only punctuation inside the classes of %s', (pattern, expected) => {
  expect(escapeClassPunctuation(pattern)).toBe(expected)
  expect(() => [new RegExp(pattern, 'v'), new RegExp(expected, 'v')]).not.toThrow()
})
