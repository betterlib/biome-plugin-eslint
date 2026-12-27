import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildPlugin } from './build-plugin'
import { formatResult } from './format-result'
import { lintWithBiome } from './lint-with-biome'
import { writeFiles } from './test-utils'

const require = createRequire(import.meta.url)

const configSource = `
const { readFileSync } = require('node:fs')
const promise = require(${JSON.stringify(require.resolve('eslint-plugin-promise'))})

const local = {
  rules: {
    'reads-file': { create: () => ({ Program: () => readFileSync('package.json') }) },
    typed: {
      meta: { docs: { requiresTypeChecking: true } },
      create: () => { throw new Error('This rule needs type information.') },
    },
  },
}

module.exports = [
  { plugins: { local, promise } },
  {
    files: ['src/lib/*.js'],
    rules: {
      eqeqeq: 'off',
      'id-length': ['warn', { min: 2 }],
      'local/typed': 'error',
      'no-var': 'error',
      'promise/param-names': 'error',
    },
  },
  { files: ['src/reads-file.js'], rules: { 'local/reads-file': 'error' } },
]`

let directory: string

const createProject = async (name: string) => {
  const root = join(directory, name)
  await writeFiles(root, {
    'biome.json': JSON.stringify({ root: true, plugins: ['./plugins/eslint.js'] }),
    'eslint.config.cjs': configSource,
    'package.json': JSON.stringify({ type: 'module' }),
    'src/lib/a.js': [
      'var used = 1 // eslint-disable-line no-var',
      'var kept = 1',
      'const x = new Promise((ok) => ok(used))',
      '',
    ].join('\n'),
    'src/other.js': 'const x = 1 /* eslint max-depth: "error" */\n',
    'src/reads-file.js': 'const x = 1\n',
  })
  return root
}

const build = (root: string, options: { keepBiomeRules?: boolean } = {}) =>
  buildPlugin({
    config: join(root, 'eslint.config.cjs'),
    outfile: join(root, 'plugins/eslint.js'),
    ...options,
  })

beforeAll(async () => {
  // The temporary directory of macOS is a symbolic link, but esbuild reports real paths.
  directory = await realpath(await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-')))
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

describe.concurrent('buildPlugin', () => {
  it('builds a plugin without the rules that Biome or missing type information rules out', async () => {
    const root = await createProject('default')

    const result = await build(root)
    const diagnostics = await lintWithBiome(root)

    expect(result).toEqual({
      biomeRules: { 'no-var': 'suspicious/noVar' },
      // Some ESLint versions import Node.js modules themselves.
      nodeModules: expect.objectContaining({
        [join(root, 'eslint.config.cjs')]: ['node:fs'],
      }),
      otherFileRules: [],
      outfile: join(root, 'plugins/eslint.js'),
      rules: ['id-length', 'local/reads-file', 'promise/param-names'],
      typeAwareRules: ['local/typed'],
    })
    expect(
      diagnostics.map(({ path, severity, start, message }) => [
        path,
        severity,
        start,
        message.split('\n')[0],
      ]),
    ).toEqual([
      ['lib/a.js', 'warning', '3:7', "Identifier name 'x' is too short (< 2). (id-length)"],
      [
        'lib/a.js',
        'error',
        '3:24',
        'Promise constructor parameters must be named to match "^_?resolve$" (promise/param-names)',
      ],
      [
        'other.js',
        'error',
        '1:1',
        'This rule is not in the Biome plugin. Enable it in the ESLint config and rebuild. (max-depth)',
      ],
      [
        'reads-file.js',
        'error',
        '1:1',
        'Rule "local/reads-file" failed: node:fs.readFileSync is not available in Biome plugins.',
      ],
    ])
  })

  it('keeps the rules that Biome implements when asked to', async () => {
    const root = await createProject('keep')

    const result = await build(root, { keepBiomeRules: true })
    const diagnostics = await lintWithBiome(root)

    expect(result.biomeRules).toEqual({})
    expect(
      diagnostics.filter(({ message }) => message.endsWith('(no-var)')).map(({ start }) => start),
    ).toEqual(['2:1'])
  })

  // Node.js detects these ES modules by their syntax, because package.json does not set `type`.
  it.each(['js', 'ts'])(
    'imports CommonJS packages into eslint.config.%s like Node.js',
    async (extension) => {
      const root = join(directory, `typeless-${extension}`)
      const plugin = `
      Object.defineProperty(exports, '__esModule', { value: true })
      exports.rules = {
        report: { create: (context) => ({ Program: (node) => context.report({ node, message: 'works' }) }) },
      }`
      await writeFiles(root, {
        'biome.json': JSON.stringify({ root: true, plugins: ['./biome-eslint.js'] }),
        [`eslint.config.${extension}`]: `
        import { existsSync } from 'node:fs'
        import { plugins } from './plugins.${extension}'
        import { rules } from './rules.cjs'
        export default [{ plugins, rules }, { name: String(existsSync) }]`,
        [`plugins.${extension}`]: `import plugin from 'compiled'\nexport const plugins = { plugin }`,
        'rules.cjs': `module.exports = { rules: { 'plugin/report': 'error' } }`,
        'node_modules/compiled/index.js': plugin,
        'node_modules/compiled/package.json': JSON.stringify({ name: 'compiled' }),
        'package.json': '{}',
        'src/a.js': 'a\n',
      })
      const config = join(root, `eslint.config.${extension}`)

      const { nodeModules } = await buildPlugin({ config, outfile: join(root, 'biome-eslint.js') })

      expect(Object.keys(nodeModules)).toContain(config)
      expect((await lintWithBiome(root)).map(({ message }) => message)).toEqual([
        'works (plugin/report)',
      ])
    },
  )

  it.each([
    ['a promise', 'Promise.resolve([{ plugins }, { rules }])'],
    ['an array with a promise', '[{ plugins }, Promise.resolve({ rules })]'],
  ])('waits for a config that exports %s', async (name, config) => {
    const root = join(directory, name.replaceAll(' ', '-'))
    await writeFiles(root, {
      'biome.json': JSON.stringify({ root: true, plugins: ['./biome-eslint.js'] }),
      'eslint.config.mjs': `
      const report = {
        create: (context) => ({ Program: (node) => context.report({ node, message: 'works' }) }),
      }
      const plugins = { local: { rules: { report } } }
      const rules = { 'local/report': 'error' }
      export default ${config}`,
      'src/a.js': 'a\n',
    })

    const result = await buildPlugin({
      config: join(root, 'eslint.config.mjs'),
      outfile: join(root, 'biome-eslint.js'),
    })

    expect(result.rules).toEqual(['local/report'])
    expect((await lintWithBiome(root)).map(({ message }) => message)).toEqual([
      'works (local/report)',
    ])
  })

  it('uses the files of a package that need neither a browser nor Node.js', async () => {
    const root = join(directory, 'worker')
    const createPlugin = (message: string) => `
      const message = ${message}
      export const rules = {
        report: { create: (context) => ({ Program: (node) => context.report({ node, message }) }) },
      }`
    await writeFiles(root, {
      'biome.json': JSON.stringify({ root: true, plugins: ['./biome-eslint.js'] }),
      'eslint.config.mjs': `
        import * as plugin from 'plugin'
        export default [{ plugins: { plugin }, rules: { 'plugin/report': 'error' } }]`,
      'node_modules/plugin/package.json': JSON.stringify({
        exports: { worker: './worker.js', browser: './browser.js', default: './node.js' },
        type: 'module',
      }),
      'node_modules/plugin/browser.js': createPlugin('document.title'),
      'node_modules/plugin/node.js': createPlugin('process.version'),
      'node_modules/plugin/worker.js': createPlugin("'worker'"),
      'src/a.js': 'a\n',
    })

    await buildPlugin({
      config: join(root, 'eslint.config.mjs'),
      outfile: join(root, 'biome-eslint.js'),
    })

    expect((await lintWithBiome(root)).map(({ message }) => message)).toEqual([
      'worker (plugin/report)',
    ])
  })

  it('reports an ESLint config that does not exist', async () => {
    await expect(buildPlugin({ config: join(directory, 'missing.js') })).rejects.toThrow(
      'missing.js',
    )
  })
})

describe('formatResult', () => {
  it('lists only the sections that apply', () => {
    const base = {
      biomeRules: {},
      nodeModules: {},
      otherFileRules: [],
      outfile: 'out.js',
      rules: ['a'],
      typeAwareRules: [],
    }

    expect(formatResult(base)).toBe('Built out.js with 1 ESLint rules.')
    expect(
      formatResult({
        ...base,
        biomeRules: { 'no-var': 'suspicious/noVar' },
        nodeModules: { plugin: ['node:fs', 'node:os'] },
        otherFileRules: ['json/empty'],
        typeAwareRules: ['ts/typed'],
      }),
    ).toMatch(
      /no-var -> suspicious\/noVar[\s\S]*ts\/typed[\s\S]*json\/empty[\s\S]*plugin: node:fs, node:os/,
    )
  })
})

it('gives the config the files and environment variables of the build', async () => {
  const root = join(directory, 'environment 1')
  const variables = {
    LINT_LEVEL: 'warn',
    NODE_ENV: 'development',
    SEVERITY_PREFIX: 'prefix',
    UNNAMED_VARIABLE: 'secret 1',
  }
  const previous = { ...process.env }
  Object.assign(process.env, variables)
  await writeFiles(root, {
    '.env': 'TOKEN=secret 2',
    '.gitignore': 'src/ignored.js\n',
    'biome.json': JSON.stringify({ root: true, plugins: ['./eslint.js'] }),
    'eslint.config.js': `
      import { existsSync, readdirSync, readFileSync } from 'node:fs'
      import { dirname, join } from 'node:path'
      import { fileURLToPath } from 'node:url'
      import { settings } from './config/settings.js'

      const read = (path) => { try { return readFileSync(path, 'utf8') } catch (error) { return error.code } }
      const ignores = read(fileURLToPath(new URL('.gitignore', import.meta.url))).split('\\n').filter(Boolean)
      const { SEVERITY_PREFIX = 'none', UNSET_VARIABLE: unset } = process.env
      const facts = [
        SEVERITY_PREFIX,
        read(join(dirname(fileURLToPath(import.meta.url)), 'missing.txt')),
        existsSync(join(import.meta.dirname, 'src')),
        existsSync(new URL('missing', import.meta.url)),
        readdirSync(new URL('src', import.meta.url)).join(),
        process.env.NODE_ENV,
        unset,
        settings.message,
      ]
      read(join(import.meta.dirname, '.env'))
      const report = {
        create: (context) => ({ Program: (node) => context.report({ node, message: facts.map(String).join(' ') }) }),
      }
      export default [
        { ignores },
        { plugins: { local: { rules: { report } } }, rules: { 'local/report': process.env['LINT_LEVEL'] } },
      ]`,
    'config/settings.js': `
      import { readFileSync } from 'node:fs'
      export const settings = JSON.parse(readFileSync(new URL('./settings.json', import.meta.url)))`,
    'config/settings.json': JSON.stringify({ message: 'from settings' }),
    'package.json': JSON.stringify({ type: 'module' }),
    'src/a.js': 'f()\n',
    'src/ignored.js': 'f()\n',
  })
  const outfile = join(root, 'eslint.js')
  try {
    await buildPlugin({ config: join(root, 'eslint.config.js'), outfile })
    // Node.js does not run the config again.
    await buildPlugin({ config: join(root, 'eslint.config.js'), outfile })
  } finally {
    process.env = previous
  }

  expect(await lintWithBiome(root)).toMatchObject([
    {
      message:
        'prefix ENOENT true false a.js,ignored.js development undefined from settings (local/report)',
      path: 'a.js',
      severity: 'warning',
    },
  ])
  const plugin = await readFile(outfile, 'utf8')
  expect(plugin).not.toContain('secret 1')
  expect(plugin).not.toContain('secret 2')
})
