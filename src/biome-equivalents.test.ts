import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { findBiomeEquivalents } from './biome-equivalents'

it('finds the stable Biome rules that match an ESLint rule exactly', async () => {
  const equivalents = await findBiomeEquivalents([
    'no-such-rule',
    'no-var',
    'react-hooks/exhaustive-deps',
    'unknown-plugin/no-var',
    'eqeqeq',
  ])

  expect(Object.fromEntries(equivalents)).toEqual({
    eqeqeq: 'suspicious/noDoubleEquals',
    'no-var': 'suspicious/noVar',
    'react-hooks/exhaustive-deps': 'correctness/useExhaustiveDependencies',
  })
})

it('finds nothing when no rule is enabled', async () => {
  expect(await findBiomeEquivalents([])).toEqual(new Map())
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

  const equivalents = await findBiomeEquivalents(['no-var'])

  expect(await readFile(configPath, 'utf8')).toBe('{ "root": true }')
  expect(equivalents.get('no-var')).toBe('suspicious/noVar')
})
