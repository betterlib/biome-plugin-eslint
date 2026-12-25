import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readMemory, runBiome, watchPeakMemory } from './run-biome.js'

const MEBIBYTE = 1024 ** 2

const plugin = `
import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
export default defineRule({
  query: ast('JS_MODULE'),
  run: (node) => registerDiagnostic(node, 'error', 'reported'),
})`

test('returns the diagnostics of Biome', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  context.after(() => rm(root, { force: true, recursive: true }))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'biome.json'), '{ "root": true, "plugins": ["./plugin.js"] }')
  await writeFile(join(root, 'package.json'), '{ "type": "module" }')
  await writeFile(join(root, 'plugin.js'), plugin)
  await writeFile(join(root, 'src/a.js'), 'export default 1\n')

  const { diagnostics } = await runBiome(root, 1)

  assert.deepEqual(
    diagnostics.map(({ message, path }) => ({ message, path })),
    [{ message: 'reported', path: 'a.js' }],
  )
})

test('reads the memory of a process', async () => {
  const memory = await readMemory(process.pid)

  assert.ok(memory > 10 * MEBIBYTE, `read ${memory} bytes`)
})

test('keeps the highest reading until the process exits', async () => {
  const child = { exitCode: null, pid: 1, signalCode: null }
  const readings = [3, 9, 5]
  const read = async () => {
    const memory = readings.shift()
    if (readings.length === 0) child.exitCode = 0
    return memory
  }

  assert.equal(await watchPeakMemory(child, read), 9)
})

test('has no peak for a process that exits before the first reading', async () => {
  const child = { exitCode: null, pid: 1, signalCode: null }
  const read = async () => {
    child.exitCode = 0
    throw new Error('No matching pid found')
  }

  assert.equal(await watchPeakMemory(child, read), undefined)
})
