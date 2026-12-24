#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises'

// Sources that are missing here are not treated as equivalents, so their rules keep running in ESLint.
const namespaces = {
  eslint: '',
  eslintBarrelFiles: 'barrel-files/',
  eslintDrizzle: 'drizzle/',
  eslintImport: 'import/',
  eslintJest: 'jest/',
  eslintJsDoc: 'jsdoc/',
  eslintJsxA11y: 'jsx-a11y/',
  eslintN: 'n/',
  eslintNext: '@next/next/',
  eslintNoSecrets: 'no-secrets/',
  eslintPlaywright: 'playwright/',
  eslintPromise: 'promise/',
  eslintQwik: 'qwik/',
  eslintReact: 'react/',
  eslintReactHooks: 'react-hooks/',
  eslintReactRefresh: 'react-refresh/',
  eslintRegexp: 'regexp/',
  eslintSolid: 'solid/',
  eslintSonarJs: 'sonarjs/',
  eslintStylistic: '@stylistic/',
  eslintTanstackQuery: '@tanstack/query/',
  eslintTurbo: 'turbo/',
  eslintTypeScript: '@typescript-eslint/',
  eslintUnicorn: 'unicorn/',
  eslintUnusedImports: 'unused-imports/',
  eslintVitest: 'vitest/',
}

const { devDependencies } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
const biomeVersion = devDependencies['@biomejs/biome']
const schema = JSON.parse(
  await readFile(
    new URL('../node_modules/@biomejs/biome/configuration_schema.json', import.meta.url),
    'utf8',
  ),
)
const installedRules = new Set(
  Object.values(schema.$defs).flatMap((definition) => Object.keys(definition.properties ?? {})),
)

const response = await fetch('https://biomejs.dev/metadata/rules.json')
if (!response.ok) throw new Error(`Could not fetch the rule metadata: ${response.status}`)
const { lints } = await response.json()

const equivalents = {}
for (const language of ['js', 'jsx', 'ts']) {
  for (const [group, rules] of Object.entries(lints.languages[language])) {
    if (group === 'nursery') continue
    for (const { name, sources } of Object.values(rules)) {
      if (!installedRules.has(name)) continue
      for (const { kind, source } of sources ?? []) {
        const [[origin, eslintRule]] = Object.entries(source)
        if (kind !== 'sameLogic' || !(origin in namespaces)) continue
        equivalents[`${namespaces[origin]}${eslintRule}`] = `${group}/${name}`
      }
    }
  }
}

const sorted = Object.fromEntries(Object.entries(equivalents).sort(([a], [b]) => (a < b ? -1 : 1)))
await writeFile(
  new URL('../src/biome-rules.json', import.meta.url),
  `${JSON.stringify(sorted, null, 2)}\n`,
)
console.log(`Wrote ${Object.keys(sorted).length} rules for Biome ${biomeVersion}.`)
