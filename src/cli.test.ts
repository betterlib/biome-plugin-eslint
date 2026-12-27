import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const originalArguments = process.argv
let directory: string

const runCli = async (...args: string[]) => {
  const output = vi.spyOn(console, 'log').mockReturnValue()
  const errors = vi.spyOn(console, 'error').mockReturnValue()
  const warnings = vi.spyOn(console, 'warn').mockReturnValue()
  process.argv = [...originalArguments.slice(0, 2), ...args]
  await import('./cli')
  const { exitCode } = process
  return {
    errors: errors.mock.calls.flat(),
    exitCode,
    output: output.mock.calls.flat(),
    warnings: warnings.mock.calls.flat(),
  }
}

const inDirectory = (name: string) => join(directory, name)

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  await writeFile(
    inDirectory('eslint.config.mjs'),
    "export default [{ rules: { 'id-length': 'error' } }]",
  )
})

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  process.argv = originalArguments
  process.exitCode = undefined
  vi.restoreAllMocks()
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

it('prints what it built', async () => {
  const outfile = inDirectory('plugin.js')
  const { output } = await runCli('-c', inDirectory('eslint.config.mjs'), '-o', outfile)

  expect(output.join('\n')).toContain(`Built ${outfile} with 1 ESLint rules.`)
})

it('prints nothing on success with --quiet', async () => {
  const result = await runCli(
    '--quiet',
    '-c',
    inDirectory('eslint.config.mjs'),
    '-o',
    inDirectory('quiet.js'),
  )

  expect(result).toEqual({ errors: [], exitCode: undefined, output: [], warnings: [] })
})

it('warns with --quiet about a config that enables no rules', async () => {
  const config = inDirectory('no-rules.mjs')
  await writeFile(config, "export default [{ rules: { 'id-length': 'off' } }]")

  const result = await runCli('--quiet', '-c', config, '-o', inDirectory('no-rules.js'))

  expect(result).toEqual({
    errors: [],
    exitCode: undefined,
    output: [],
    warnings: [
      'Warning: The ESLint config enables no rules for JavaScript or TypeScript, so the plugin reports nothing.',
    ],
  })
})

it('does not warn when all rules are left to Biome', async () => {
  const config = inDirectory('biome-rules.mjs')
  await writeFile(config, "export default [{ rules: { 'no-var': 'error' } }]")

  const { warnings } = await runCli('-c', config, '-o', inDirectory('biome-rules.js'))

  expect(warnings).toEqual([])
})

it('prints errors with --quiet', async () => {
  const { errors, exitCode } = await runCli('--quiet', '-c', inDirectory('missing.mjs'))

  expect(exitCode).toBe(1)
  expect(errors.join('\n')).toContain('missing.mjs')
})
