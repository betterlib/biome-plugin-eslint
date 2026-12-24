import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type ESLint, Linter } from 'eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bundlePlugin } from './bundle'

type BiomeDiagnostic = {
  severity: string
  message: string
  location: {
    path: string
    start: { line: number; column: number }
    end: { line: number; column: number }
  }
}

const require = createRequire(import.meta.url)
const promise: ESLint.Plugin = require('eslint-plugin-promise')
const biomePath = require.resolve('@biomejs/biome/bin/biome')
const runtimePath = fileURLToPath(new URL('./runtime.ts', import.meta.url))

let directory: string

const writeFiles = async (files: Record<string, string>) => {
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), contents)
  }
}

const createProject = async (name: string, entry: string, files: Record<string, string>) => {
  const root = join(directory, name)
  await writeFiles({
    [`${name}/biome.json`]: JSON.stringify({ root: true, plugins: ['./plugin.js'] }),
    [`${name}/entry.js`]: `import { createEslintRule } from ${JSON.stringify(runtimePath)}\n${entry}`,
    [`${name}/package.json`]: JSON.stringify({ type: 'module' }),
    ...Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [`${name}/src/${path}`, contents]),
    ),
  })
  await bundlePlugin({ entry: join(root, 'entry.js'), outfile: join(root, 'plugin.js') })
  return root
}

const lint = async (root: string) => {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      process.execPath,
      [biomePath, 'lint', '--only=plugin', '--reporter=json', '--max-diagnostics=none', 'src'],
      { cwd: root, maxBuffer: 1024 ** 3 },
      (error, stdout, stderr) => (stdout ? resolve(stdout) : reject(error ?? new Error(stderr))),
    )
  })
  const { diagnostics }: { diagnostics: BiomeDiagnostic[] } = JSON.parse(output)
  return diagnostics
    .map(({ severity, message, location: { path, start, end } }) => ({
      path: path.replaceAll('\\', '/').replace(/^src\//, ''),
      severity,
      message,
      start: `${start.line}:${start.column}`,
      end: `${end.line}:${end.column}`,
    }))
    .sort((a, b) => `${a.path} ${a.start}`.localeCompare(`${b.path} ${b.start}`))
}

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
      (await lint(root)).map(({ path, message }) => [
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
      (await lint(root)).map(({ severity, message, start, end }) => [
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

    expect(await lint(root)).toEqual([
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

    const actual = (await lint(root)).map(
      ({ path, start, message }) => `${path}:${start} ${message}`,
    )

    expect(expected.length).toBeGreaterThan(20)
    expect(actual.sort()).toEqual(expected.sort())
  })
})
