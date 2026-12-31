import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { lintWithBiome } from './lint-with-biome'
import { createPluginProject, writeFiles } from './test-utils'

const eslintPath = createRequire(import.meta.url).resolve('eslint/package.json')

const fixture = {
  'common.cjs': `
    const path = require('path')
    let commented
    ;({
      // esbuild keeps this comment.
      commented: /* and this one */ commented,
    } = { commented: 'value' })
    module.exports = {
      assignedWithComment: () => commented,
      ownCommonJsFiles: () => require('own-files/lib/common.cjs'),
      requiredPath: () => path.join('a', '../b'),
      missingPackage: () => require('not-installed'),
      resolvedPackages: () => {
        const hasPackage = (name) => {
          try {
            return Boolean(require.resolve(name))
          } catch (error) {
            if (error.code === 'MODULE_NOT_FOUND') return false
            throw error
          }
        }
        return [hasPackage('globals'), hasPackage('not-installed')]
      },
      unknownPackage: (context) => require.resolve(context.filename),
    }`,
  'node_modules/own-files/package.json': JSON.stringify({ type: 'module', version: '1.2.3' }),
  'node_modules/own-files/lib/require.js': `
    import { createRequire } from 'node:module'
    const url = import.meta.url
    export const load = url ? createRequire(url) : require`,
  'node_modules/own-files/lib/index.js': `
    import { existsSync } from 'node:fs'
    import { basename, dirname, join } from 'node:path'
    import { fileURLToPath } from 'node:url'
    import { load } from './require.js'
    const file = fileURLToPath(import.meta.url)
    export const { version } = load('../package.json')
    export const existing = ['require.js', 'REQUIRE.js'].map((name) => existsSync(join(dirname(file), name)))
    export const names = [basename(file), basename(import.meta.dirname), basename(import.meta.filename)]
    export const text = 'import.meta.url'
    export const loadOther = () => load('./require.js')`,
  'node_modules/own-files/lib/common.cjs': `
    const { existsSync } = require('fs')
    const { basename, join } = require('path')
    const { fileURLToPath, pathToFileURL } = require('url')
    const url = pathToFileURL(__filename).href
    exports.manifest = require('module').createRequire(url)('../package.json').version
    exports.names = [basename(__dirname), basename(__filename), basename(fileURLToPath(url))]
    exports.existing = existsSync(join(__dirname, 'index.js'))
    exports.text = '__filename'`,
  'node_modules/native/package.json': JSON.stringify({
    main: 'main.cjs',
    browser: 'browser.js',
    type: 'module',
  }),
  'node_modules/native/main.cjs': 'exports.Resolver = class {}',
  'node_modules/native/browser.js': `export * from 'native-wasm32'`,
  'node_modules/native-binding/package.json': JSON.stringify({ main: 'index.js', napi: {} }),
  'node_modules/native-binding/index.js': `
    try {
      module.exports = require('./binding.node')
    } catch {
      if (!process.versions.node) throw new Error('Cannot find native binding.')
      module.exports.parse = () => {}
    }`,
  'node_modules/extends-files/package.json': '{}',
  'node_modules/extends-files/index.js': `
    exports.base = () => [require.resolve('./base'), require.resolve('./missing')]`,
  'node_modules/extends-files/base.js': '',
  'addon.node': '',
  'data.json': JSON.stringify({ from: 'data.json' }),
  'large.json': JSON.stringify({ 'a-b': 'x'.repeat(10_000) }),
  'index.js': `
    import assert from 'node:assert'
    import strictAssert from 'node:assert/strict'
    import { existsSync, readFileSync } from 'node:fs'
    import { createRequire, isBuiltin } from 'node:module'
    import { isIP } from 'node:net'
    import { homedir } from 'node:os'
    import path, { join } from 'node:path'
    import * as pathNamespace from 'path'
    import process, { cwd } from 'node:process'
    import { URL as ImportedURL } from 'node:url'
    import { isDeepStrictEqual } from 'node:util'
    import { isRegExp } from 'node:util/types'
    import { ESLint, Linter, SourceCode } from 'eslint'
    import { builtinRules } from 'eslint/use-at-your-own-risk'
    import globals from 'globals'
    import { base } from 'extends-files'
    import fs from 'node:fs'
    import { Resolver } from 'native'
    import { parse } from 'native-binding'
    import * as ownFiles from 'own-files/lib/index.js'
    import common from './common.cjs'
    import large from './large.json' with { type: 'json' }

    const load = createRequire(import.meta.url)
    const loadedModules = Object.keys(createRequire(import.meta.url).cache ?? {})
    const { readFile } = fs.promises
    class CustomESLint extends ESLint {}
    class CustomSourceCode extends SourceCode {}

    const lazy = {
      get pattern() {
        const pattern = /a/
        Object.defineProperty(lazy, 'pattern', { value: pattern })
        return pattern
      },
    }

    export default {
      ...common,
      lazyGetter: () => ['a', 'b', 'a'].map((text) => lazy.pattern.test(text)),
      defaultPath: () => path.join('a', '../b'),
      namedPath: () => join('a', '../b'),
      namespacePath: () => pathNamespace.join('a', '../b'),
      workingDirectories: () => [cwd(), process.cwd(), globalThis.process.cwd()],
      resolvedDirectory: () => path.resolve(cwd()) === cwd(),
      filename: ({ filename }) => path.relative(cwd(), filename).split(path.sep),
      filenameInDirectory: ({ filename }) => filename.startsWith(cwd() + path.sep),
      looksLikeNode: () => [typeof process.nextTick, Boolean(process.versions.node)],
      assertPasses: () => [assert(1), assert.equal(1, '1'), strictAssert.equal(1, 1)].length,
      assertFails: () => assert(false, 'custom message'),
      looseAssertFails: () => assert.equal(1, 2),
      strictAssertFails: () => strictAssert.equal(1, '1'),
      builtins: () => ['fs', 'node:fs', 'node:test', 'test', 'eslint'].map((name) => isBuiltin(name)),
      ownFiles: () => [ownFiles.version, ownFiles.existing, ownFiles.names, ownFiles.text],
      nativePackage: () => new Resolver(),
      nativeBinding: () => parse(),
      loadedModules: () => loadedModules,
      promisedFile: () => readFile('data.json'),
      resolvedFile: () => base(),
      nativeAddon: () => load('./addon.node'),
      otherModule: () => ownFiles.loadOther(),
      unavailableStack: () => {
        try {
          return existsSync('biome.json')
        } catch (error) {
          return error.stack
        }
      },
      createdRequire: () => load('./data.json'),
      largeJson: () => [large['a-b'].length, load('./large.json')['a-b'].length],
      typescript: () => load('typescript'),
      ownManifest: () => JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')).name,
      otherFile: () => readFileSync('biome.json', 'utf8'),
      unavailableFunction: () => existsSync('biome.json'),
      homeDirectory: () => typeof homedir(),
      deepEqual: () => [isDeepStrictEqual({ a: [1] }, { a: [1] }), isDeepStrictEqual({ a: 1 }, { a: '1' })],
      regexpCheck: () => [isRegExp(/a/), isRegExp('a')],
      setNotation: () => 'a, b; c'.split(/[,;]/v),
      graphemes: () => Array.from(new Intl.Segmenter().segment('\u{1F468}‍\u{1F469}‍\u{1F467}é'), ({ index }) => index),
      addressVersions: () => [isIP('127.0.0.1'), isIP('::1'), isIP('text')],
      listFormat: () => new Intl.ListFormat('en-US', { type: 'disjunction' }).format(['a', 'b', 'c']),
      urls: () => {
        const isUrlBeforeUse = {} instanceof URL
        const url = new URL('../b?q=あ#c', 'HTTP://ユーザー.example:80/a/')
        return [
          url.href,
          url.searchParams.get('q'),
          url instanceof URL && url instanceof ImportedURL,
          isUrlBeforeUse || {} instanceof URL,
          URL.canParse('http://a b/'),
          new URLSearchParams({ a: '1 2' }).toString(),
        ]
      },
      invalidUrl: () => {
        try {
          return new URL('text')
        } catch (error) {
          return error instanceof TypeError
        }
      },
      localeCompare: () => ['b', 'A', 'a', 'B', 'é', 'f', '_', '1', 'あ'].sort((a, b) => a.localeCompare(b)),
      collator: () => ['a10', 'B', 'a2'].sort(new Intl.Collator('en', { numeric: true }).compare),
      collatorWithoutNew: () => Intl.Collator('en', { sensitivity: 'base' }).compare('a', 'Á'),
      unavailableOrder: () => 'a'.localeCompare('b', 'sv'),
      globalsPackage: () => globals.browser.window,
      eslintClass: () => new CustomESLint(),
      sourceCodeClass: () => new CustomSourceCode(),
      eslintVersion: () => ESLint.version === Linter.version,
      omittedCoreRule: () => builtinRules.get('eqeqeq').meta.type,
      coreRuleCount: () => builtinRules.size > 200 && [...builtinRules.keys()].includes('eqeqeq'),
    }`,
  'package.json': JSON.stringify({ name: 'fixture', type: 'module', main: 'index.js' }),
}

let directory: string
let results: Record<string, unknown>

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  await writeFiles(join(directory, 'node_modules'), {
    ...Object.fromEntries(
      Object.entries(fixture).map(([path, contents]) => [`fixture/${path}`, contents]),
    ),
    'globals/package.json': JSON.stringify({ name: 'globals', main: 'index.js' }),
    'globals/index.js': 'module.exports = { browser: { window: false } }',
    // The fixture must find ESLint, like a plugin that is installed next to it.
    'eslint/package.json': JSON.stringify({
      name: 'eslint',
      exports: { './universal': './universal.cjs', './use-at-your-own-risk': './unsupported.cjs' },
    }),
    'eslint/universal.cjs': `module.exports = require(${JSON.stringify(join(eslintPath, '../lib/universal.js'))})`,
    'eslint/unsupported.cjs': `module.exports = require(${JSON.stringify(join(eslintPath, '../lib/unsupported-api.js'))})`,
  })
  await createPluginProject(
    directory,
    `
    import features from 'fixture'
    const run = (feature, context) => {
      try {
        return feature(context)
      } catch ({ code, message }) {
        return { code, message }
      }
    }
    // A rule that catches the error of an unavailable feature fails, so only the features that need
    // the real context run inside the rule.
    const needsContext = ([name]) => name.startsWith('filename')
    const entries = Object.entries({ ...features, configUrl: () => String(import.meta.url) })
    const runAll = (selected, context) => selected.map(([name, feature]) => [name, run(feature, context)])
    const results = runAll(entries.filter((entry) => !needsContext(entry)), { filename: 'a.js' })
    const report = {
      create: (context) => ({
        Program: (node) => {
          for (const result of [...results, ...runAll(entries.filter(needsContext), context)]) {
            const data = { text: encodeURIComponent(JSON.stringify(result)) }
            context.report({ node, message: '{{text}}', data })
          }
        },
      }),
    }
    export const eslint = createEslintRule({
      plugins: { test: { rules: { report } } },
      rules: { 'test/report': 'error' },
    })`,
    { 'a.js': 'a\n' },
  )
  results = Object.fromEntries(
    (await lintWithBiome(directory)).map(({ message }) =>
      JSON.parse(decodeURIComponent(message.replace(' (test/report)', ''))),
    ),
  )
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

it('provides node:path for every kind of import', () => {
  expect(results).toMatchObject({
    defaultPath: 'b',
    namedPath: 'b',
    namespacePath: 'b',
    requiredPath: 'b',
  })
})

it('provides the working directory without looking like Node.js', async () => {
  const directories = results.workingDirectories as string[]

  expect(await Promise.all(directories.map((path) => realpath(path)))).toEqual(
    Array(3).fill(await realpath(directory)),
  )
  expect(results.looksLikeNode).toEqual(['undefined', false])
})

it('uses the same path format for the working directory, the file and node:path', () => {
  expect(results).toMatchObject({
    filename: ['src', 'a.js'],
    filenameInDirectory: true,
    resolvedDirectory: true,
  })
})

it('provides node:assert, node:os and node:util functions', () => {
  expect(results).toMatchObject({
    assertFails: { message: 'custom message' },
    assertPasses: 3,
    deepEqual: [true, false],
    homeDirectory: 'string',
    looseAssertFails: { message: '1 == 2' },
    regexpCheck: [true, false],
    strictAssertFails: { message: '1 === 1' },
  })
})

it('loads the files of a package, and fails for other files', () => {
  expect(results).toMatchObject({
    builtins: [true, true, true, false, false],
    configUrl: 'undefined',
    createdRequire: { from: 'data.json' },
    largeJson: [10_000, 10_000],
    nativeAddon: { message: 'addon.node is not available in Biome plugins.' },
    nativePackage: { message: 'native is not available in Biome plugins.' },
    nativeBinding: { message: 'native-binding is not available in Biome plugins.' },
    loadedModules: [],
    promisedFile: { message: 'node:fs.promises.readFile is not available in Biome plugins.' },
    resolvedFile: { message: "Cannot find module './missing'" },
    otherModule: { message: 'require("./require.js") is not available in Biome plugins.' },
    ownFiles: ['1.2.3', [true, false], ['index.js', 'lib', 'index.js'], 'import.meta.url'],
    ownCommonJsFiles: {
      existing: true,
      manifest: '1.2.3',
      names: ['lib', 'common.cjs', 'common.cjs'],
      text: '__filename',
    },
    otherFile: { message: 'node:fs.readFileSync is not available in Biome plugins.' },
    ownManifest: 'fixture',
    unavailableStack: 'Error: node:fs.existsSync is not available in Biome plugins.',
    unavailableFunction: { message: 'node:fs.existsSync is not available in Biome plugins.' },
  })
})

it('fails like Node.js when a package is not installed', () => {
  expect(results).toMatchObject({
    missingPackage: { code: 'MODULE_NOT_FOUND', message: "Cannot find module 'not-installed'" },
    typescript: { code: 'MODULE_NOT_FOUND' },
  })
})

it('resolves the packages that the code names, and fails for others', () => {
  expect(results).toMatchObject({
    resolvedPackages: [true, false],
    unknownPackage: { message: expect.stringContaining('is not available in Biome plugins.') },
  })
})

it('provides JavaScript features that the engine lacks', () => {
  expect(results).toMatchObject({ graphemes: [0, 8], setNotation: ['a', ' b', ' c'] })
})

it('assigns to variables that have a comment in a pattern', () => {
  expect(results).toMatchObject({ assignedWithComment: 'value' })
})

it('leaves the globals package unchanged', () => {
  expect(results).toMatchObject({ globalsPackage: false })
})

it('reads a getter that replaces itself with its value', () => {
  expect(results).toMatchObject({ lazyGetter: [true, false, true] })
})

it('joins lists and classifies IP addresses like Node.js', () => {
  expect(results).toMatchObject({ addressVersions: [4, 6, 0], listFormat: 'a, b, or c' })
})

it('parses URLs like Node.js', () => {
  const { href } = new URL('../b?q=あ#c', 'HTTP://ユーザー.example:80/a/')

  expect(results).toMatchObject({
    invalidUrl: true,
    urls: [href, 'あ', true, false, false, 'a=1+2'],
  })
})

it('compares strings like Node.js', () => {
  expect(results).toMatchObject({
    collator: ['a2', 'a10', 'B'],
    collatorWithoutNew: 0,
    localeCompare: ['_', '1', 'a', 'A', 'b', 'B', 'é', 'f', 'あ'],
    unavailableOrder: { message: 'The order of the locale sv is not available in Biome plugins.' },
  })
})

it('provides ESLint classes to extend and core rules that the config does not use', () => {
  expect(results).toMatchObject({
    coreRuleCount: true,
    eslintClass: { message: 'ESLint is not available in Biome plugins.' },
    eslintVersion: true,
    omittedCoreRule: 'suggestion',
    sourceCodeClass: { message: 'SourceCode is not available in Biome plugins.' },
  })
})
