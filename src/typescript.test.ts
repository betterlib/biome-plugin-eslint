import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ESLint, Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { lintWithBiome } from './lint-with-biome'
import { createPluginProject } from './test-utils'

const require = createRequire(import.meta.url)
const { parser } = tseslint
const plugin: ESLint.Plugin = tseslint.plugin

const files = {
  'component.tsx': `import type { FC } from 'react'
export const Title: FC<{ text: any }> = ({ text }) => <h1 title={text!}>{text as any}</h1>
export function wrap<T extends unknown>(value: T): Function { let unused: {} = value!; return () => value }
`,
  'declarations.d.ts': `declare module 'x' { export const a: any; export interface Empty {} }
declare namespace N { type T = Object }
`,
  'syntax.ts': `/* 日本語 */ namespace Inner { export const a = 1 }
enum Duplicate { A = 1, B = 1 }
// @ts-ignore
abstract class Example<const T> { constructor(private readonly x: any) { this.x } declare y: String; accessor z = 1 }
const value = <any>1 satisfies number
function overload(a: string): void
function overload(a: number): void
function overload(a: unknown) { var self = this; return a }
type Mapped = { readonly [K in keyof Example<1>]?: Example<1>[K] } | \`\${number}px\`
import fs = require('fs')
export { Inner, Duplicate, Example, value, overload, type Mapped, fs }
`,
  'long.ts': `const text = ${Array(120).fill("'a'").join(' + ')} as any
`,
}

const rules = Object.fromEntries(
  Object.entries(plugin.rules ?? {})
    .filter(
      ([, { meta }]) => !meta?.deprecated && !(meta?.docs && 'requiresTypeChecking' in meta.docs),
    )
    .map(([name]) => [`@typescript-eslint/${name}`, 'error' as const]),
)

let directory: string

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

it('reports what ESLint reports in Node.js, even if the config asks for type information', async () => {
  await createPluginProject(
    directory,
    `import tseslint from ${JSON.stringify(require.resolve('typescript-eslint'))}
    export const eslint = createEslintRule([tseslint.configs.base, {
      files: ['**/*.ts', '**/*.tsx'],
      languageOptions: { parserOptions: { projectService: true } },
      rules: ${JSON.stringify(rules)},
    }])`,
    files,
  )
  const linter = new Linter()
  const expected = Object.entries(files).flatMap(([path, text]) =>
    linter
      .verify(
        text,
        {
          files: ['**/*.ts', '**/*.tsx'],
          languageOptions: { parser },
          plugins: { '@typescript-eslint': plugin },
          rules,
        },
        { filename: path },
      )
      .map(
        ({ line, column, message, ruleId }) => `${path}:${line}:${column} ${message} (${ruleId})`,
      ),
  )

  const actual = (await lintWithBiome(directory)).map(
    ({ path, start, message }) => `${path}:${start} ${message}`,
  )

  expect(expected.length).toBeGreaterThan(20)
  expect(actual.sort()).toEqual(expected.sort())
}, 120_000)
