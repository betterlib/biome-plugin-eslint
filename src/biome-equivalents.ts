import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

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
 * Asks the installed Biome which of the given ESLint rules it implements itself.
 *
 * Returns the name of the Biome rule for each of those ESLint rules. `biome migrate` leaves out
 * nursery rules and rules that only resemble the ESLint rule.
 */
export const findBiomeEquivalents = async (ids: string[]) => {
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
