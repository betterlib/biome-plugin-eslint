import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ESLint, Linter } from 'eslint'
import { listEnabledRules } from './classify-rules'

type MigratedConfig = {
  overrides?: { includes: string[]; linter?: { rules?: Record<string, unknown> } }[]
}

const run = promisify(execFile)
const biomePath = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome')

const listRules = (groups: Record<string, unknown>) =>
  Object.entries(groups).flatMap(([group, rules]) =>
    typeof rules === 'object' && rules !== null
      ? Object.keys(rules).map((rule) => `${group}/${rule}`)
      : [],
  )

/**
 * Returns the prefix that the rules of a plugin usually have, from the name of its package.
 *
 * @example
 * getUsualNamespace({ meta: { name: '@typescript-eslint/eslint-plugin' } }) // => '@typescript-eslint'
 */
const getUsualNamespace = ({ meta }: ESLint.Plugin) =>
  meta?.namespace ?? meta?.name?.replace(/(^|\/)eslint-plugin(-|$)/, '$1').replace(/\/$/, '')

/** Finds the usual names of the rules of plugins that the config registers under another name. */
const findUsualNames = (config: Linter.Config[], ids: string[]) => {
  const namespaces = new Map(
    config.flatMap(({ plugins = {} }) =>
      Object.entries(plugins).map(([name, plugin]) => [name, getUsualNamespace(plugin)] as const),
    ),
  )
  return new Map(
    ids.flatMap((id) => {
      const separator = id.lastIndexOf('/')
      const configured = id.slice(0, separator)
      const usual = separator < 0 ? undefined : namespaces.get(configured)
      return usual && usual !== configured ? [[id, usual + id.slice(separator)] as const] : []
    }),
  )
}

/**
 * Finds the rules enabled in a config that the installed Biome implements itself, with the name of the
 * Biome rule. Shared configs often register a plugin under a name that Biome does not know.
 */
export const findBiomeEquivalents = async (config: Linter.Config[]) => {
  const ids = listEnabledRules(config)
  const usualNames = findUsualNames(config, ids)
  const equivalents = await migrateRules([...new Set([...ids, ...usualNames.values()])])
  return new Map(
    ids.flatMap((id) => {
      const rule = equivalents.get(usualNames.get(id) ?? id) ?? equivalents.get(id)
      return rule ? [[id, rule] as const] : []
    }),
  )
}

/**
 * Asks the installed Biome which of the given ESLint rules it implements itself.
 *
 * Returns the name of the Biome rule for each of those ESLint rules. `biome migrate` leaves out
 * nursery rules and rules that only resemble the ESLint rule.
 */
const migrateRules = async (ids: string[]) => {
  const directory = await mkdtemp(join(tmpdir(), 'biome-plugin-eslint-'))
  try {
    // Biome does not say which ESLint rule a migrated rule comes from, so each rule gets an override
    // of its own, with its index as the file name.
    const overrides = ids.map((id, index) => ({ files: [`${index}`], rules: { [id]: 'error' } }))
    await writeFile(join(directory, '.eslintrc.json'), JSON.stringify({ root: true, overrides }))
    await writeFile(join(directory, 'biome.json'), JSON.stringify({ root: true }))
    // Without `--config-path`, BIOME_CONFIG_PATH would make Biome overwrite the user's config.
    const args = ['migrate', 'eslint', '--write', `--config-path=${directory}`]
    await run(process.execPath, [biomePath, ...args], { cwd: directory })
    const migrated: MigratedConfig = JSON.parse(
      await readFile(join(directory, 'biome.json'), 'utf8'),
    )
    return new Map(
      (migrated.overrides ?? []).flatMap(({ includes: [index], linter }) =>
        listRules(linter?.rules ?? {})
          .slice(0, 1)
          .map((rule) => [ids[Number(index)], rule] as const),
      ),
    )
  } finally {
    await rm(directory, { force: true, maxRetries: 5, recursive: true })
  }
}
