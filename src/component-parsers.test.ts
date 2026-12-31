import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Linter } from 'eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildPlugin } from './build-plugin'
import { parseComponentScripts } from './component-parsers'
import { lintWithBiome } from './lint-with-biome'
import { writeFiles } from './test-utils'

const require = createRequire(import.meta.url)
const importFrom = (name: string) => JSON.stringify(fileURLToPath(import.meta.resolve(name)))

describe('in Biome', () => {
  let directory: string

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  })

  afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

  const lint = async (name: string, config: string, files: Record<string, string>) => {
    const root = join(directory, name)
    await writeFiles(root, {
      'biome.json': JSON.stringify({
        root: true,
        html: { experimentalFullSupportEnabled: true },
        plugins: ['./biome-eslint.js'],
      }),
      'eslint.config.js': `
        import { createRequire } from 'node:module'
        const require = createRequire(import.meta.url)
        ${config}`,
      'package.json': JSON.stringify({ type: 'module' }),
      ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`src/${path}`, text])),
    })
    await buildPlugin({
      config: join(root, 'eslint.config.js'),
      keepBiomeRules: true,
      outfile: join(root, 'biome-eslint.js'),
    })
    return (await lintWithBiome(root)).map(
      ({ path, start, message }) => `${path}:${start} ${message}`,
    )
  }

  it('runs the rules of eslint-plugin-vue on scripts', async () => {
    const messages = await lint(
      'vue',
      `const vue = require(${JSON.stringify(require.resolve('eslint-plugin-vue'))})
      export default [
        ...vue.configs['flat/base'],
        { files: ['**/*.{js,vue}'], rules: { 'no-var': 'error', 'vue/no-dupe-keys': 'error' } },
      ]`,
      {
        'TodoItem.vue': `<script>
export default {
  props: { a: Number },
  data() { return { a: 1 } },
}
</script>
<template><p v-for="b in a">{{ b }}</p></template>
`,
        'plain.js': 'var a\n',
      },
    )

    expect(messages).toEqual([
      'plain.js:1:1 Unexpected var, use let or const instead. (no-var)',
      "TodoItem.vue:4:21 Duplicate key 'a'. May cause name collision in script or template tag. (vue/no-dupe-keys)",
    ])
  })

  it('runs the rules of eslint-plugin-svelte on scripts', async () => {
    const messages = await lint(
      'svelte',
      `const { default: svelte } = require(${importFrom('eslint-plugin-svelte')})
      export default [
        ...svelte.configs.base,
        { files: ['**/*.{js,svelte}'], rules: { 'no-var': 'error', 'svelte/no-inspect': 'error' } },
      ]`,
      {
        'component.svelte': '<script>\nlet a = $state(1)\n$inspect(a)\n</script>\n<p>{a}</p>\n',
        'module.svelte.js': 'var a = $state(1)\n',
      },
    )

    expect(messages).toEqual(
      expect.arrayContaining([
        'component.svelte:3:1 Do not use $inspect directive (svelte/no-inspect)',
        'module.svelte.js:1:1 Unexpected var, use let or const instead. (no-var)',
      ]),
    )
    expect(messages.filter((message) => /Parsing error|errored/.test(message))).toEqual([])
  })

  it('checks the scripts of Astro files', async () => {
    const messages = await lint(
      'astro',
      `const parser = require(${importFrom('astro-eslint-parser')})
      export default {
        files: ['**/*.astro'],
        languageOptions: { parser },
        rules: { 'no-var': 'error' },
      }`,
      { 'page.astro': '---\nvar a = 1\n---\n<p>{a}</p>\n' },
    )

    expect(messages).toEqual(['page.astro:2:1 Unexpected var, use let or const instead. (no-var)'])
  })
})

describe('the parser of the scripts', () => {
  const createParser = (name: string) => ({
    meta: { name },
    parseForESLint: (_code: string, options?: unknown) => ({ ast: { name, options } }),
  })
  const typescript = createParser('typescript-eslint/parser')
  const custom = createParser('custom')

  const parse = (name: string, filePath: string, parser?: unknown, others: unknown[] = []) => {
    const languageOptions = { parser: createParser(name), parserOptions: { parser } }
    const configs = [
      { languageOptions },
      ...others.map((other) => ({ languageOptions: { parser: other } })),
    ] as Linter.Config[]
    const replaced = parseComponentScripts(configs)[0].languageOptions?.parser as ReturnType<
      typeof createParser
    >
    return replaced.parseForESLint('', { filePath, parser }).ast
  }

  it('is the one in the parser options', () => {
    expect(parse('astro-eslint-parser', 'a.astro', custom, [typescript])).toMatchObject({
      name: 'custom',
    })
    expect(parse('vue-eslint-parser', 'a.vue', custom)).toMatchObject({
      name: 'vue-eslint-parser',
      options: { filePath: 'a.vue.js', parser: custom },
    })
  })

  it('is typescript-eslint if the options do not name one for every language', () => {
    const languages = { js: 'espree', ts: typescript }

    expect(parse('astro-eslint-parser', 'a.astro', languages)).toMatchObject(typescript.meta)
    expect(parse('astro-eslint-parser', 'a.astro', undefined, [typescript])).toMatchObject(
      typescript.meta,
    )
  })

  it('stays the same for other files and other parsers', () => {
    expect(parse('svelte-eslint-parser', 'a.svelte.js', custom)).toMatchObject({
      name: 'svelte-eslint-parser',
      options: { filePath: 'a.svelte.js' },
    })
    expect(parse('custom', 'a.vue')).toMatchObject({
      name: 'custom',
      options: { filePath: 'a.vue' },
    })
  })
})
