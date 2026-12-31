import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { lintWithBiome } from './lint-with-biome'
import { createPluginProject } from './test-utils'

const coreRules = [
  'no-unassigned-vars',
  'no-undef',
  'no-unused-vars',
  'no-useless-assignment',
  'no-var',
  'prefer-const',
  // Older versions of ESLint lack `no-unassigned-vars`.
].filter((rule) => builtinRules.has(rule))

const files = {
  'component.astro': '---\nconst x = 1\nvar y = 2\n---\n<p>{x}{y}</p>\n',
  'component.svelte': `<script>
let value = ''
let element
const focus = () => { const unused = 1; element.focus() }
</script>
<input bind:value={value} bind:this={element} onclick={focus}>
`,
  'component.vue': `<script>
let shared = 1
</script>
<script setup>
import Child from './Child.vue'
let count = 1
count = 2
function add() { shared++ }
</script>
<template><Child @click="count++; add()">{{ count }}</Child></template>
`,
  'module.js': 'let x = 1\ny()\n',
  'module.svelte.js': 'let x = 1\n',
}

let directory: string
let messages: string[]

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  const rules = Object.fromEntries(coreRules.map((rule) => [rule, 'error']))
  const config = { files: ['**/*.{astro,js,svelte,vue}'], rules }
  await createPluginProject(
    directory,
    `export const eslint = createEslintRule(${JSON.stringify(config)})`,
    files,
    { biomeConfig: { html: { experimentalFullSupportEnabled: true } }, coreRules },
  )
  messages = (await lintWithBiome(directory)).map(
    ({ path, start, message }) => `${path}:${start} ${message}`,
  )
})

afterAll(() => rm(directory, { force: true, maxRetries: 5, recursive: true }))

const messagesOf = (path: string) => messages.filter((message) => message.startsWith(`${path}:`))

it('does not report variables that the rest of a component may use', () => {
  expect(messagesOf('component.vue')).toEqual([])
})

it('still reports problems that do not depend on the rest of a component', () => {
  expect(messagesOf('component.astro')).toEqual([
    'component.astro:3:1 Unexpected var, use let or const instead. (no-var)',
  ])
  expect(messagesOf('component.svelte')).toEqual([
    "component.svelte:4:29 'unused' is assigned a value but never used. (no-unused-vars)",
  ])
})

it('checks files that contain only a script completely', () => {
  const unusedVariable = (path: string) => [
    `${path}:1:5 'x' is assigned a value but never used. (no-unused-vars)`,
    `${path}:1:5 'x' is never reassigned. Use 'const' instead. (prefer-const)`,
  ]
  expect(messagesOf('module.js')).toEqual([
    ...unusedVariable('module.js'),
    "module.js:2:1 'y' is not defined. (no-undef)",
  ])
  expect(messagesOf('module.svelte.js')).toEqual(unusedVariable('module.svelte.js'))
})
