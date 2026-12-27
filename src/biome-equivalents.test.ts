import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Linter } from 'eslint'
import { expect, it, onTestFinished, vi } from 'vitest'
import { findBiomeEquivalents } from './biome-equivalents'

const enable = (ids: string[], plugins?: Linter.Config['plugins']): Linter.Config[] => [
  { plugins, rules: Object.fromEntries(ids.map((id) => [id, 'error'])) },
]

it('finds the stable Biome rules that match an ESLint rule exactly', async () => {
  const equivalents = await findBiomeEquivalents(
    enable([
      'no-such-rule',
      'no-var',
      'react-hooks/exhaustive-deps',
      'unknown-plugin/no-var',
      'eqeqeq',
    ]),
  )

  expect(Object.fromEntries(equivalents)).toEqual({
    eqeqeq: 'suspicious/noDoubleEquals',
    'no-var': 'suspicious/noVar',
    'react-hooks/exhaustive-deps': 'correctness/useExhaustiveDependencies',
  })
})

it.each([
  ['its package', { name: '@typescript-eslint/eslint-plugin' }, 'ts/no-explicit-any'],
  ['its namespace', { namespace: '@typescript-eslint' }, 'ts/no-explicit-any'],
  ['a package without a scope', { name: 'eslint-plugin-react-hooks' }, 'ts/exhaustive-deps'],
])('recognizes a plugin with a custom name by %s', async (_name, meta, id) => {
  const equivalents = await findBiomeEquivalents(enable([id], { ts: { meta } }))

  expect([...equivalents.keys()]).toEqual([id])
})

it('accepts the usual name for a plugin whose package Biome does not know', async () => {
  const plugins = { 'react-hooks': { meta: { name: 'eslint-plugin-fork' } } }

  const equivalents = await findBiomeEquivalents(enable(['react-hooks/exhaustive-deps'], plugins))

  expect(equivalents.size).toBe(1)
})

it('finds nothing when no rule is enabled', async () => {
  expect(await findBiomeEquivalents([{}])).toEqual(new Map())
})

it('does not touch the Biome config that BIOME_CONFIG_PATH points to', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  onTestFinished(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const configPath = join(directory, 'biome.json')
  await writeFile(configPath, '{ "root": true }')
  vi.stubEnv('BIOME_CONFIG_PATH', directory)

  const equivalents = await findBiomeEquivalents(enable(['no-var']))

  expect(await readFile(configPath, 'utf8')).toBe('{ "root": true }')
  expect(equivalents.get('no-var')).toBe('suspicious/noVar')
})
