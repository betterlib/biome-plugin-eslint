import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { shallowRecursion } from './shallow-recursion'

type Scope = {
  type: string
  block: { range: number[] }
  dynamic: boolean
  directCallToEvalScope: boolean
  variables: { name: string }[]
  references: { identifier: { range: number[] }; resolved: { name: string } | null }[]
}

const eslintPath = createRequire(import.meta.url).resolve('eslint/package.json')
const requireFromEslint = createRequire(eslintPath)
const originalAcorn = requireFromEslint('acorn')
const originalScope = requireFromEslint('eslint-scope')

const chain = `a${'.b(c, () => { let d; d(eval("e")) })[f(g)]'.repeat(20)}`
const parserOptions = { ecmaVersion: 'latest', locations: true, ranges: true }

let directory: string
let acorn: typeof originalAcorn
let scope: typeof originalScope
let sources: string[]

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  const outfile = join(directory, 'patched.cjs')
  await build({
    bundle: true,
    format: 'cjs',
    outfile,
    platform: 'node',
    plugins: [shallowRecursion],
    stdin: {
      contents: 'exports.acorn = require("acorn"); exports.scope = require("eslint-scope")',
      resolveDir: dirname(eslintPath),
    },
  })
  const patched = createRequire(import.meta.url)(outfile)
  acorn = patched.acorn
  scope = patched.scope
  const paths = ['acorn', 'eslint-scope', 'esquery'].map((name) => requireFromEslint.resolve(name))
  sources = [
    chain,
    'x = a || b && c ** d ** -e + (f ?? g) * h in i; for (var j = 1 + 2 + 3 in k);',
    ...(await Promise.all(paths.map((path) => readFile(path, 'utf8')))),
  ]
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

describe('acorn', () => {
  it('creates the same syntax tree', () => {
    for (const source of sources) {
      const actual = JSON.stringify(acorn.parse(source, parserOptions))
      expect(actual === JSON.stringify(originalAcorn.parse(source, parserOptions))).toBe(true)
    }
  })

  it('calls the method of a parser that adds operators for every operand', () => {
    const countCalls = ({ Parser }: typeof originalAcorn) => {
      let calls = 0
      class Extended extends Parser {
        parseExprOp(...args: unknown[]) {
          calls += 1
          return super.parseExprOp(...args)
        }
      }
      Extended.parse('a + b * c + d', parserOptions)
      return calls
    }

    expect(countCalls(acorn)).toBe(countCalls(originalAcorn))
  })
})

describe('eslint-scope', () => {
  // The references of a scope are in the order in which the analysis visits them.
  const describeScopes = ({ analyze }: typeof originalScope, source: string) =>
    analyze(originalAcorn.parse(source, parserOptions), {
      ecmaVersion: 2024,
    }).scopes.map((scope: Scope) => [
      scope.type,
      scope.block.range,
      scope.dynamic,
      scope.directCallToEvalScope,
      scope.variables.map(({ name }) => name),
      scope.references.map(({ identifier, resolved }) => [identifier.range, resolved?.name]),
    ])

  it('finds the same scopes and references in the same order', () => {
    for (const source of sources) {
      expect(describeScopes(scope, source)).toEqual(describeScopes(originalScope, source))
    }
    expect(describeScopes(scope, chain)).toHaveLength(21)
  })
})
