import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildPlugin } from './build-plugin'
import { lintWithBiome } from './lint-with-biome'
import { writeFiles } from './test-utils'

let directory: string

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-')))
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

const createRule = (message: string) =>
  `{ meta: { docs: { recommended: true } }, create: (context) => ({ Program: (node) => context.report({ node, message: '${message}' }) }) }`

// Each rule reports the name of its file, so the bundle contains the name if it contains the rule.
const formats = {
  'CommonJS modules': {
    type: 'commonjs',
    files: {
      'index.js': `
        const rules = {
          base: require('./rules/base'),
          compiled: require('./rules/compiled').default,
          enabled: require('./rules/enabled'),
          unused: require('./rules/unused'),
          utility: require('./rules/utility').rule,
        }
        const recommended = Object.keys(rules).filter((name) => rules[name].meta.docs.recommended)
        module.exports = { recommended, rules }`,
      'rules/base.js': `module.exports = ${createRule('from-base')}`,
      'rules/compiled.js': `Object.defineProperty(exports, '__esModule', { value: true })
        exports.default = ${createRule('from-compiled')}`,
      'rules/enabled.js': `const base = require('./base')
        const { suffix } = require('./utility')
        module.exports = {
          meta: base.meta,
          create: (context) => base.create({ report: ({ node, message }) => context.report({ node, message: message + suffix }) }),
        }`,
      'rules/unused.js': `module.exports = ${createRule('from-unused')}`,
      'rules/utility.js': `exports.suffix = '!'\nexports.rule = ${createRule('from-utility')}`,
    },
  },
  'ES modules': {
    type: 'module',
    files: {
      'index.js': `
        import base from './rules/base.js'
        import { compiled } from './rules/compiled.js'
        import enabled from './rules/enabled.js'
        import unused from './rules/unused.js'
        import { rule as utility } from './rules/utility.js'
        const rules = { base, compiled, enabled, unused, utility }
        const recommended = Object.keys(rules).filter((name) => rules[name].meta.docs.recommended)
        export default { recommended, rules }`,
      'rules/base.js': `export default ${createRule('from-base')}`,
      'rules/compiled.js': `export const compiled = ${createRule('from-compiled')}`,
      'rules/enabled.js': `import base from './base.js'
        import { suffix } from './utility.js'
        export default {
          meta: base.meta,
          create: (context) => base.create({ report: ({ node, message }) => context.report({ node, message: message + suffix }) }),
        }`,
      'rules/unused.js': `export default ${createRule('from-unused')}`,
      'rules/utility.js': `export const suffix = '!'\nexport const rule = ${createRule('from-utility')}`,
    },
  },
}

const omitted =
  'This rule is not in the Biome plugin. Enable it in the ESLint config and rebuild. (plugin/unused)'

it.each(Object.entries(formats))(
  'leaves out rules in %s that the config does not enable',
  async (name, { files, type }) => {
    const root = join(directory, name.replace(' ', '-'))
    await writeFiles(root, {
      'biome.json': JSON.stringify({ root: true, plugins: ['./biome-eslint.js'] }),
      'eslint.config.mjs': `
        import plugin from 'eslint-plugin-local'
        if (plugin.recommended.length !== 5) throw new Error('The plugin cannot read its rules.')
        export default [{ plugins: { plugin }, rules: { 'plugin/enabled': 'error', 'plugin/base': 'off' } }]`,
      'package.json': '{}',
      'src/a.js': 'a\n',
      'src/b.js': '/* eslint plugin/unused: "error" */\n',
      ...Object.fromEntries(
        Object.entries(files).map(([path, contents]) => [
          `node_modules/eslint-plugin-local/${path}`,
          contents,
        ]),
      ),
      'node_modules/eslint-plugin-local/package.json': JSON.stringify({
        main: 'index.js',
        name: 'eslint-plugin-local',
        type,
      }),
    })
    const outfile = join(root, 'biome-eslint.js')

    await buildPlugin({ config: join(root, 'eslint.config.mjs'), outfile })
    const bundle = await readFile(outfile, 'utf8')
    const diagnostics = await lintWithBiome(root)

    // The enabled rule needs `base` and a function next to `utility`.
    expect(new Set(bundle.match(/"from-\w+"/g))).toEqual(new Set(['"from-base"', '"from-utility"']))
    expect(diagnostics.map(({ message, path }) => [path, message]).sort()).toEqual([
      ['a.js', 'from-base! (plugin/enabled)'],
      ['b.js', omitted],
      ['b.js', 'from-base! (plugin/enabled)'],
    ])
  },
)

it('keeps a rule that is enabled under one of its names', async () => {
  const root = join(directory, 'names')
  await writeFiles(root, {
    'biome.json': JSON.stringify({ root: true, plugins: ['./biome-eslint.js'] }),
    'eslint.config.mjs': `
      import first from './rules/first.mjs'
      import second from './rules/second.mjs'
      const rules = { alias: first, first, second }
      export default [{ plugins: { local: { rules } }, rules: { 'local/alias': 'error' } }]`,
    'package.json': '{}',
    'rules/first.mjs': `export default ${createRule('from-first')}`,
    'rules/second.mjs': `export default ${createRule('from-second')}`,
    'src/a.js': 'a\n',
  })

  await buildPlugin({
    config: join(root, 'eslint.config.mjs'),
    outfile: join(root, 'biome-eslint.js'),
  })

  expect((await lintWithBiome(root)).map(({ message }) => message)).toEqual([
    'from-first (local/alias)',
  ])
})
