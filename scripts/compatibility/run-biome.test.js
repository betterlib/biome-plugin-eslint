import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import pidusage from 'pidusage'
import { runBiome, watchPeakMemory } from './run-biome.js'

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

test('measures the peak memory of a process', async (context) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
  context.after(() => child.kill())
  const watching = watchPeakMemory(child)

  // By the time the second reading ends, the watcher has finished its first one.
  await pidusage(child.pid)
  await pidusage(child.pid)
  child.kill()

  const memory = await watching
  assert.ok(memory > 10 * MEBIBYTE, `measured ${memory} bytes`)
})
