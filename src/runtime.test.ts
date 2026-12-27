import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ESLint, Linter } from 'eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lintWithBiome } from './lint-with-biome'
import { createPluginProject } from './test-utils'

const require = createRequire(import.meta.url)
const promise: ESLint.Plugin = require('eslint-plugin-promise')

let directory: string

const createProject = (name: string, contents: string, files: Record<string, string>) =>
  createPluginProject(join(directory, name), contents, files)

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

describe.concurrent('source text', () => {
  const files = {
    'bom.js': '\uFEFFvar a = 1\n',
    'comments.js': '/* only\n a comment */\n',
    'common.cjs': "#!/usr/bin/env node\n'use strict'\nmodule.exports = 1\n",
    'crlf.js': '// lead\r\nvar a = 1; // trail\r\n\r\nexport { a }',
    'element.js': 'export const a = <b title="x">\n  text &amp; {/* c */}\n</b>\n',
    'empty.js': '',
    'long-chain.js': `export const a = ${Array(100).fill('b').join(' + ')}\n`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: This is the source text of a file.
    'unicode.js': "const s = '\u{1F600}日本語', t = `a${s}\n  b`, r = /[a-z]+\\/x/gu\n",
  }

  it('is identical to the file for every kind of root and trivia', async () => {
    const root = await createProject(
      'text',
      `
      const report = {
        create: (context) => ({
          Program: () => context.report({
            loc: { line: 1, column: 0 },
            message: '{{text}}',
            data: { text: encodeURIComponent((context.sourceCode.hasBOM ? '\\uFEFF' : '') + context.sourceCode.text) },
          }),
        }),
      }
      export const eslint = createEslintRule({
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { test: { rules: { report } } },
        rules: { 'test/report': 'error' },
      })`,
      files,
    )

    const texts = Object.fromEntries(
      (await lintWithBiome(root)).map(({ path, message }) => [
        path,
        decodeURIComponent(message.replace(' (test/report)', '')),
      ]),
    )

    expect(texts).toEqual(files)
  })
})

describe.concurrent('diagnostics', () => {
  it('highlights the reported node, or the token or comment at its start', async () => {
    const root = await createProject(
      'highlight',
      `
      const report = {
        create: (context) => ({
          CallExpression: (node) => context.report({ node, message: 'call' }),
          VariableDeclaration: ({ loc }) => context.report({ loc: loc.start, message: 'start' }),
          Program: () => {
            for (const comment of context.sourceCode.getAllComments()) {
              context.report({ loc: comment.loc, message: 'comment' })
            }
            context.report({ loc: { line: 0, column: 0 }, message: 'file' })
            context.report({ loc: { line: 99, column: 0 }, message: 'past the end' })
          },
        }),
      }
      export const eslint = createEslintRule({
        plugins: { test: { rules: { report } } },
        rules: { 'test/report': 'warn' },
      })`,
      { 'a.js': "'use strict'\n// note\nconst a = call(\n  1,\n)\n" },
    )

    expect(
      (await lintWithBiome(root)).map(({ severity, message, start, end }) => [
        message,
        severity,
        start,
        end,
      ]),
    ).toEqual([
      ['file (test/report)', 'warning', '1:1', '1:13'],
      ['comment (test/report)', 'warning', '2:1', '2:8'],
      ['start (test/report)', 'warning', '3:1', '3:6'],
      ['call (test/report)', 'warning', '3:11', '5:2'],
      ['past the end (test/report)', 'warning', '6:1', '6:1'],
    ])
  })

  it('adds the position to the message if Biome cannot point to it', async () => {
    const root = await createProject(
      'position',
      `
      const report = {
        create: (context) => ({
          Literal: ({ loc }) => context.report({
            loc: { line: loc.start.line, column: loc.start.column + 3 },
            message: 'inside',
          }),
        }),
      }
      export const eslint = createEslintRule({
        plugins: { test: { rules: { report } } },
        rules: { 'test/report': 'warn' },
      })`,
      { 'a.js': "\ncall('\u{1F600}text')\n" },
    )

    expect((await lintWithBiome(root)).map(({ message, start }) => [message, start])).toEqual([
      ['inside (test/report at 2:9)', '2:6'],
    ])
  })

  it('applies files and ignores relative to the plugin, and eslint-disable comments', async () => {
    const root = await createProject(
      'config',
      `export const eslint = createEslintRule([
        { ignores: ['src/ignored.js'] },
        { files: ['src/strict/*.js'], rules: { 'no-var': 'error' } },
      ])`,
      {
        'ignored.js': 'var a = 1\n',
        'loose.js': 'var a = 1\n',
        'strict/a.js': 'var a = 1\nvar b = 1 // eslint-disable-line no-var\n',
        'unmatched.ts': 'var a: number = 1\n',
      },
    )

    expect(await lintWithBiome(root)).toEqual([
      {
        path: 'strict/a.js',
        severity: 'error',
        message: 'Unexpected var, use let or const instead. (no-var)',
        start: '1:1',
        end: '1:10',
      },
    ])
  })
})

describe.concurrent('disabled rules', () => {
  it('only reports unused comments that name none of them', async () => {
    const root = await createProject(
      'disabled',
      `
      const never = { create: () => ({}) }
      const strict = { ...never, meta: { schema: [{ type: 'array' }] } }
      export const eslint = createEslintRule({
        linterOptions: { reportUnusedDisableDirectives: 'warn' },
        plugins: { test: { rules: { never, strict } } },
        rules: { 'no-undef': 'error', 'no-var': 'error', 'test/never': 'error', 'test/strict': 'error' },
      }, { disabledRules: ['no-var', 'test/strict'] })`,
      {
        'a.js': [
          'var a = 1 // eslint-disable-line no-var',
          'let b = 1 // eslint-disable-line test/strict, no-undef',
          'let c = 1 // eslint-disable-line test/never',
          'let d = 1 // eslint-disable-line',
          'missing // eslint-disable-line no-undef',
        ].join('\n'),
      },
    )

    expect((await lintWithBiome(root)).map(({ start, message }) => [start, message])).toEqual([
      ['2:11', "Unused eslint-disable directive (no problems were reported from 'no-undef')."],
      ['3:11', "Unused eslint-disable directive (no problems were reported from 'test/never')."],
    ])
  })
})

describe.concurrent('failing rules', () => {
  it('reports each one and keeps the diagnostics of the others', async () => {
    const root = await createProject(
      'failing',
      `
      const fail = (message) => { throw new Error(message) }
      const rules = {
        first: { create: () => fail('in create') },
        second: { create: () => ({ Identifier: () => fail('in a visitor') }) },
        third: { create: () => ({ 'Program:exit': () => fail('on exit') }) },
        works: { create: (context) => ({ Literal: (node) => context.report({ node, message: 'works' }) }) },
      }
      export const eslint = createEslintRule({
        plugins: { test: { rules } },
        rules: {
          'test/first': 'error',
          'test/second': 'warn',
          'test/works': 'warn',
          'test/third': 'error',
          'no-var': 'error',
        },
      })`,
      { 'a.js': 'var a = 1\n', 'empty.js': '' },
    )

    const diagnostics = (await lintWithBiome(root)).map(({ path, severity, start, message }) => [
      path,
      severity,
      start,
      message.split('\n')[0],
    ])

    expect(diagnostics.sort()).toEqual([
      ['a.js', 'error', '1:1', `Rule "test/first" failed: in create`],
      ['a.js', 'error', '1:1', 'Rule "test/second" failed: in a visitor'],
      ['a.js', 'error', '1:1', 'Rule "test/third" failed: on exit'],
      ['a.js', 'error', '1:1', 'Unexpected var, use let or const instead. (no-var)'],
      ['a.js', 'warning', '1:9', 'works (test/works)'],
      ['empty.js', 'error', '1:1', `Rule "test/first" failed: in create`],
      ['empty.js', 'error', '1:1', 'Rule "test/third" failed: on exit'],
    ])
  })

  it('warns about a rule that catches the error of an unavailable feature', async () => {
    const root = await createProject(
      'caught',
      `
      import { existsSync } from 'node:fs'
      const exists = () => { try { return existsSync('a.js') } catch { return false } }
      exists()
      const reportMissing = { create: (context) => ({
        Identifier: (node) => { if (!exists()) context.report({ node, message: 'missing' }) },
      }) }
      const reportName = { create: (context) => ({
        Identifier: (node) => context.report({ node, message: node.name }),
      }) }
      const rules = {
        'reads-files': reportMissing,
        works: reportName,
        get lazy() { throw new Error('loaded') },
      }
      const plugins = { test: { rules } }
      export const eslint = createEslintRule([
        { plugins, rules: { 'test/reads-files': 'error' } },
        { plugins, rules: { 'test/works': 'error' } },
      ])`,
      { 'a.js': 'a\n', 'empty.js': '' },
    )

    const diagnostics = await lintWithBiome(root)

    expect(diagnostics.map(({ path, severity, message }) => [path, severity, message])).toEqual([
      [
        'a.js',
        'warning',
        'Rule "test/reads-files" may miss problems or report wrong ones: node:fs.existsSync is not available in Biome plugins.',
      ],
      ['a.js', 'error', 'missing (test/reads-files)'],
      ['a.js', 'error', 'a (test/works)'],
    ])
  }, 30_000)
})

describe.concurrent('speed', () => {
  it('prepares the config once for all files that a thread checks', async () => {
    const root = await createProject(
      'reuse',
      `
      let reads = 0
      const report = {
        create: (context) => ({
          Program: (node) => context.report({ node, message: 'config reads: ' + reads }),
        }),
      }
      export const eslint = createEslintRule({
        plugins: { test: { rules: { report } } },
        get rules() {
          reads++
          return { 'test/report': 'error' }
        },
      })`,
      Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`${index}.js`, 'a\n'])),
    )

    const messages = (await lintWithBiome(root)).map(({ message }) => message)

    expect(messages).toHaveLength(100)
    expect(new Set(messages).size).toBe(1)
  })
})

describe.concurrent('recursion limit', () => {
  const createDeepProject = (name: string, files: Record<string, string>) =>
    createProject(
      name,
      `export const eslint = createEslintRule({
        languageOptions: { globals: { a: false } },
        rules: { 'no-undef': 'error' },
      })`,
      files,
    )

  it('checks files with long expressions', async () => {
    const files = {
      'calls.js': `a${'.b(() => missing)'.repeat(150)}\n`,
      'operators.js': `a(${Array(350).fill('a').join(' + ')} + missing)\n`,
    }
    const root = await createDeepProject('long', files)

    const diagnostics = await lintWithBiome(root)

    expect(diagnostics.filter(({ message }) => !message.startsWith("'missing'"))).toEqual([])
    expect(diagnostics.filter(({ path }) => path === 'calls.js')).toHaveLength(150)
    expect(diagnostics.filter(({ path }) => path === 'operators.js')).toHaveLength(1)
  })

  it('explains why a file was not checked, and checks the others', async () => {
    const root = await createDeepProject('deep', {
      'a-deep.js': `${'a(() => { '.repeat(60)}${'})'.repeat(60)}\n`,
      'b.js': 'missing\n',
    })

    const messages = (await lintWithBiome(root)).map(
      ({ path, message }) => `${path} ${message.split('\n')[0]}`,
    )

    expect(messages.sort()).toEqual([
      expect.stringContaining('a-deep.js ESLint did not check this file'),
      expect.stringContaining('a-deep.js Rule eslint errored: RuntimeLimitError'),
      "b.js 'missing' is not defined. (no-undef)",
    ])
  })
})

describe.concurrent('eslint-plugin-promise', () => {
  const rules = Object.fromEntries(
    Object.keys(promise.rules ?? {}).map((name) => [`promise/${name}`, 'error' as const]),
  )
  const files = {
    'callbacks.js': `
function read(path, callback) {
  load(path).then((data) => callback(null, data)).catch((error) => callback(error))
}
read('a', (error, data) => { if (error) throw error; Promise.resolve(data).then(use) })
`,
    'chains.js': `
load().then((value) => { use(value) })
load().then((a) => { return load(a).then((b) => { return b }) }).catch(() => {})
load().then(() => Promise.resolve(1)).catch(() => Promise.reject(new Error('x')))
load().then(done, failed)
load().finally(() => { return 1 })
`,
    'constructors.js': `
const a = new Promise((ok, fail) => { ok(1); fail(2) })
const b = new Promise.resolve(1)
Promise.all()
Promise.done()
async function run() { await load().then((value) => value) }
`,
  }

  it('reports what ESLint reports in Node.js', async () => {
    const root = await createProject(
      'promise',
      `import promise from ${JSON.stringify(require.resolve('eslint-plugin-promise'))}
      export const eslint = createEslintRule({ plugins: { promise }, rules: ${JSON.stringify(rules)} })`,
      files,
    )
    const linter = new Linter()
    const expected = Object.entries(files).flatMap(([path, text]) =>
      linter
        .verify(text, { plugins: { promise }, rules }, { filename: path })
        .map(
          ({ line, column, message, ruleId }) => `${path}:${line}:${column} ${message} (${ruleId})`,
        ),
    )

    const actual = (await lintWithBiome(root)).map(
      ({ path, start, message }) => `${path}:${start} ${message}`,
    )

    expect(expected.length).toBeGreaterThan(20)
    expect(actual.sort()).toEqual(expected.sort())
  })
})
