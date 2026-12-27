import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareRules, parseBiomeDiagnostics, toBiomePosition } from './compare.js'

const at = (start, message, path = 'a.js') => ({ path, start, message })
const rule = (start, message, path = 'a.js') => ({ path, start, message, ruleId: 'x/y' })

const LIMITATION =
  'Rule "x/y" may miss problems or report wrong ones: fs is not available in Biome plugins.'

const cases = [
  ['equal diagnostics match', [rule('1:1', 'm')], [at('1:1', 'm (x/y)')], 'same'],
  ['no diagnostics verify nothing', [], [], 'unverified'],
  ['a column differs', [rule('1:2', 'm')], [at('1:1', 'm (x/y)')], 'moved'],
  ['a line differs', [rule('2:1', 'm')], [at('1:1', 'm (x/y)')], 'moved'],
  ['a position is part of the message', [rule('1:5', 'm')], [at('1:1', 'm (x/y at 1:5)')], 'moved'],
  ['a message differs', [rule('1:1', 'm')], [at('1:1', 'n (x/y)')], 'different', 'Other message'],
  [
    'a repeated diagnostic is missing',
    [rule('1:1', 'm'), rule('1:1', 'm')],
    [at('1:1', 'm (x/y)')],
    'different',
    'Missing diagnostics',
  ],
  ['a diagnostic is added', [], [at('1:1', 'm (x/y)')], 'different', 'Additional diagnostics'],
  [
    'a rule fails',
    [rule('1:1', 'm')],
    [at('1:1', `Rule "x/y" failed: Error while loading rule 'x/y': no fs\nOccurred while linting`)],
    'different',
    'no fs',
  ],
  [
    'a rule fails because a feature is not available',
    [rule('1:1', 'm')],
    [at('1:1', 'Rule "x/y" failed: fs is not available in Biome plugins.')],
    'unavailable',
    'fs is not available in Biome plugins.',
  ],
  [
    'a feature is not available and the diagnostics differ',
    [],
    [at('1:1', LIMITATION), at('1:1', 'm (x/y)')],
    'unavailable',
    'fs is not available in Biome plugins.',
  ],
  [
    'a feature is not available but nothing was reported',
    [],
    [at('1:1', LIMITATION)],
    'unavailable',
    'fs is not available in Biome plugins.',
  ],
  [
    'a feature is not available but the diagnostics are equal',
    [rule('1:1', 'm')],
    [at('1:1', LIMITATION), at('1:1', 'm (x/y)')],
    'same',
  ],
  [
    'a general message that Node.js also reports is not a failure',
    [rule('1:1', 'm'), { ...rule('1:1', 'config'), ruleId: null }],
    [at('1:1', 'm (x/y)'), at('1:1', 'config')],
    'same',
  ],
  [
    'files that fail as a whole are ignored',
    [rule('1:1', 'm'), rule('1:1', 'm', 'deep.js')],
    [at('1:1', 'm (x/y)'), at('1:1', 'Parsing error: stack', 'deep.js')],
    'same',
  ],
]

for (const [name, expected, diagnostics, status, cause] of cases) {
  test(name, () => {
    const biome = parseBiomeDiagnostics(diagnostics, expected)
    const [result] = compareRules({ rules: ['x/y'], expected, biome })
    assert.equal(result.status, status)
    assert.equal(result.cause, cause)
  })
}

const positions = [
  ['plain text keeps the column', 'let a = b', 1, 9, '1:9'],
  ['an emoji before the position counts once', "f('😀', b)", 1, 9, '1:8'],
  ['an emoji on another line does not count', '// 😀\r\nlet a = b', 2, 9, '2:9'],
  ['a position before the file moves to its start', 'a', 0, 0, '1:1'],
  ['a missing position moves to the start of the file', 'a', undefined, undefined, '1:1'],
]

for (const [name, source, line, column, expected] of positions) {
  test(name, () => {
    assert.equal(toBiomePosition(source, line, column), expected)
  })
}
