import type { Linter } from 'eslint'
import { expect, it } from 'vitest'
import { classifyRules } from './classify-rules'

const classify = (...config: Linter.Config[]) => classifyRules(config, new Map())
const rules = { 'a/rule': 'error' } as const

it.each<Linter.Config>([
  { files: ['**/*.json'] },
  { files: ['*.{css,scss}', '**/*.md'] },
  { files: ['**/*.md/*.js'] },
  { files: [['src/**', '**/*.json']] },
  { language: 'json/json' },
])('leaves out the rules for %j', (object) => {
  expect(classify({ ...object, rules })).toMatchObject({ otherFileRules: ['a/rule'], rules: [] })
})

it.each<Linter.Config>([
  {},
  { files: ['src/**'] },
  { files: ['src/a.test.ts'] },
  { files: ['*.{json,mjs}'] },
  { files: ['!**/*.json'] },
  { files: ['**/*.vue'] },
  { files: ['**/*.json', '**/*.js'] },
  { files: [() => true] } as unknown as Linter.Config,
  { language: 'js/js' },
])('keeps the rules for %j', (object) => {
  expect(classify({ ...object, rules })).toMatchObject({ otherFileRules: [], rules: ['a/rule'] })
})

it('keeps a rule that applies to scripts in another object', () => {
  expect(classify({ files: ['*.json'], rules }, { rules }).rules).toEqual(['a/rule'])
})
