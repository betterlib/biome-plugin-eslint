import { expect, it } from 'vitest'
import { toBiomeSeverity } from './severity'

it.each([
  [1, 'warning'],
  [2, 'error'],
] as const)('converts ESLint severity %i to %s', (severity, expected) => {
  expect(toBiomeSeverity(severity)).toBe(expected)
})
