import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runBiome } from './run-biome.js'

const MEBIBYTE = 1024 ** 2

// Keeps Biome running for long enough to read its memory.
const plugin = `
import { ast, defineRule, registerDiagnostic } from '@biomejs/runtime/plugin'
export default defineRule({
  query: ast('JS_MODULE'),
  run: (node) => {
    const end = Date.now() + 3000
    while (Date.now() < end) {}
    registerDiagnostic(node, 'error', 'reported')
  },
})`

test('returns the diagnostics and the memory of Biome', async (context) => {
  const root = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  context.after(() => rm(root, { force: true, recursive: true }))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'biome.json'), '{ "root": true, "plugins": ["./plugin.js"] }')
  await writeFile(join(root, 'package.json'), '{ "type": "module" }')
  await writeFile(join(root, 'plugin.js'), plugin)
  await writeFile(join(root, 'src/a.js'), 'export default 1\n')

  const { diagnostics, memory } = await runBiome(root, 1)

  assert.deepEqual(
    diagnostics.map(({ message, path }) => ({ message, path })),
    [{ message: 'reported', path: 'a.js' }],
  )
  assert.ok(memory > 10 * MEBIBYTE, `measured ${memory} bytes`)
})
