import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ESLint, Linter } from 'eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { lintWithBiome } from './lint-with-biome'
import { createPluginProject } from './test-utils'

const pluginPath = createRequire(import.meta.url).resolve('eslint-plugin-react-hooks')
const plugin = reactHooks as unknown as ESLint.Plugin

const files = {
  'effects.jsx': `import { useEffect, useMemo, useRef, useState } from 'react'
export function Counter({ items, onChange }) {
  const [total, setTotal] = useState(0)
  const ref = useRef(null)
  useEffect(() => { setTotal(items.length) }, [items])
  useMemo(() => { onChange(total) }, [])
  return <div ref={ref}>{ref.current}{Date.now()}</div>
}
`,
  'render.js': `import { useState } from 'react'
let shared = 0
export function Page(props) {
  const [open, setOpen] = useState(false)
  setOpen(true)
  props.title = 'x'
  shared = 1
  if (open) { useState(1) }
  const Inner = () => <p>{props.title}</p>
  try { return <Inner /> } catch { return null }
}
`,
}

const rules = Object.fromEntries(
  Object.keys(plugin.rules ?? {}).map((name) => [`react-hooks/${name}`, 'error' as const]),
)
const languageOptions = { parserOptions: { ecmaFeatures: { jsx: true } } }

let directory: string

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

it('reports what the React Compiler finds in Node.js', async () => {
  const config = {
    files: ['**/*.js', '**/*.jsx'],
    languageOptions,
    rules,
  }
  await createPluginProject(
    directory,
    `import reactHooks from ${JSON.stringify(pluginPath)}
    export const eslint = createEslintRule({
      ...${JSON.stringify(config)},
      plugins: { 'react-hooks': reactHooks },
    })`,
    files,
  )
  const linter = new Linter()
  const expected = Object.entries(files).flatMap(([path, text]) =>
    linter
      .verify(text, { ...config, plugins: { 'react-hooks': plugin } }, { filename: path })
      .map(
        ({ line, column, message, ruleId }) => `${path}:${line}:${column} ${message} (${ruleId})`,
      ),
  )

  // hermes-parser gives fewer positions than the parser in Biome, so Node.js lacks this hint.
  const hint = /\n\nInferred dependencies: `.*`(?= \()/
  const actual = (await lintWithBiome(directory)).map(
    ({ path, start, message }) => `${path}:${start} ${message.replace(hint, '')}`,
  )

  expect(expected.length).toBeGreaterThan(6)
  expect(actual.sort()).toEqual(expected.sort())
}, 120_000)
