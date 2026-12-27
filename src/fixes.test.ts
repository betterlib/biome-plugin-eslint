import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLoopDetection, mergeFixes, toTokenChange } from './fixes'
import { fixWithBiome, lintWithBiome } from './lint-with-biome'
import { createPluginProject } from './test-utils'

describe('mergeFixes', () => {
  it('joins the fixes in the order of the text and skips those that overlap', () => {
    const merged = mergeFixes('0123456789', [
      { range: [6, 8], text: 'c' },
      { range: [1, 3], text: 'a' },
      { range: [2, 5], text: 'overlaps' },
      { range: [3, 4], text: 'touches' },
    ])

    expect(merged).toEqual({ range: [1, 8], text: 'a345c' })
  })
})

describe('toTokenChange', () => {
  // `a /*x*/ = 1` with the comment after `a`, as Biome splits it.
  const text = 'a /*x*/ = 1'
  const tokens = [
    { start: 0, coreStart: 0, coreEnd: 1, end: 8 },
    { start: 8, coreStart: 8, coreEnd: 9, end: 10 },
    { start: 10, coreStart: 10, coreEnd: 11, end: 11 },
  ]

  it('only changes the token if nothing around it changes', () => {
    expect(toTokenChange(text, tokens, { range: [0, 1], text: 'bc' })).toEqual({
      first: 0,
      last: 0,
      anchor: 0,
      anchorText: 'bc',
    })
  })

  it('includes other tokens if the comment next to the token changes', () => {
    expect(toTokenChange(text, tokens, { range: [2, 7], text: '/*y*/' })).toEqual({
      first: 0,
      last: 1,
      anchor: 1,
      anchorText: 'a /*y*/ =',
    })
  })
})

describe('createLoopDetection', () => {
  it('finds texts that keep coming back, but not checks of the same text', () => {
    const isLoop = createLoopDetection()
    const alternate = () => [isLoop('a.js', 'x'), isLoop('a.js', 'y')]

    expect(Array.from({ length: 5 }, () => isLoop('a.js', 'x'))).not.toContain(true)
    expect([alternate(), alternate(), alternate()].flat()).not.toContain(true)
    expect(alternate()).toEqual([true, true])
    expect(isLoop('b.js', 'x')).toBe(false)
  })
})

describe.concurrent('fixes in Biome', () => {
  let directory: string
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  })
  afterAll(() => rm(directory, { recursive: true, force: true }))

  // Replaces texts wherever they are, so that the tests control where a fix begins and ends.
  const createReplaceRule = (replacements: Record<string, string>) => `
    const replace = {
      meta: { fixable: 'code' },
      create: ({ report, sourceCode: { text } }) => ({
        Program: () => {
          for (const [search, replacement] of Object.entries(${JSON.stringify(replacements)})) {
            for (let start = text.indexOf(search); start !== -1; start = text.indexOf(search, start + 1)) {
              const end = start + search.length
              report({
                loc: { line: 1, column: 0 },
                message: search,
                fix: (fixer) => fixer.replaceTextRange([start, end], replacement),
              })
            }
          }
        },
      }),
    }
    export const eslint = createEslintRule({
      files: ['**/*.{js,jsx,vue}'],
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { test: { rules: { replace } } },
      rules: { 'test/replace': 'error' },
    })`

  const fix = async (
    name: string,
    replacements: Record<string, string>,
    files: Record<string, string>,
  ) => {
    const root = await createPluginProject(
      join(directory, name),
      createReplaceRule(replacements),
      files,
    )
    await fixWithBiome(root)
    const paths = Object.keys(files)
    const texts = await Promise.all(paths.map((path) => readFile(join(root, 'src', path), 'utf8')))
    return { root, fixed: Object.fromEntries(paths.map((path, index) => [path, texts[index]])) }
  }

  it('writes exactly the new text, wherever the fix is', async () => {
    const createTemplate = (word: string) => `f(\`${word} in \${y} ${word} in \`)`
    const { fixed } = await fix(
      'places',
      {
        'old()': 'updated(1, 2)',
        'let x = 1\n': '',
        ' // drop': '',
        '/* old */': '/* new */',
        'text in ': 'words in ',
        'x + y': 'y + x',
        '\n\n\n': '\n\n',
        ';\t': ';',
        'END\n': 'end',
      },
      {
        'bom.js': '\uFEFFold()\n',
        'comment.js': '// first\nold() // drop\n/* old */\nold()\n// END\n',
        'lines.js': `let y = 2\nlet x = 1\nf(x + y);\t\n\n\n${createTemplate('text')}\r\n`,
        'only.js': 'let x = 1\n',
        'shebang.js': '#!/usr/bin/env node\nold()\n',
        'view.vue': '<template><p>old()</p></template>\n<script>\nold()\n/* old */</script>\n',
        'view.jsx': 'f(<p>text in {/* old */ x + y} 😀 text in </p>)\n',
      },
    )

    expect(fixed).toEqual({
      'bom.js': '\uFEFFupdated(1, 2)\n',
      'comment.js': '// first\nupdated(1, 2)\n/* new */\nupdated(1, 2)\n// end',
      'lines.js': `let y = 2\nf(y + x);\n\n${createTemplate('words')}\r\n`,
      'only.js': '',
      'shebang.js': '#!/usr/bin/env node\nupdated(1, 2)\n',
      'view.vue':
        '<template><p>old()</p></template>\n<script>\nupdated(1, 2)\n/* new */</script>\n',
      'view.jsx': 'f(<p>words in {/* new */ y + x} 😀 words in </p>)\n',
    })
  })

  it('applies many fixes and keeps the file valid', async () => {
    const { fixed, root } = await fix(
      'many',
      { old: 'updated' },
      { 'a.js': 'f(old) // old\n'.repeat(200) },
    )

    expect(fixed).toEqual({ 'a.js': 'f(updated) // updated\n'.repeat(200) })
    expect(await lintWithBiome(root)).toEqual([])
  })

  it('stops if fixes undo each other', async () => {
    const { root } = await fix('loop', { 'f(1)': 'f(2)', 'f(2)': 'f(1)' }, { 'a.js': 'f(1)\n' })

    expect(await lintWithBiome(root)).toHaveLength(1)
  })
})
