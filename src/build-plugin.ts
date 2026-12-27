import { existsSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Linter } from 'eslint'
import { findBiomeEquivalents } from './biome-equivalents'
import { bundlePlugin } from './bundle'
import { classifyRules } from './classify-rules'
import { omitDisabledRules } from './omit-disabled-rules'
import { recordReads } from './record-reads'
import { getRuntimePath } from './runtime-path'

export type BuildPluginOptions = {
  /** Path of the ESLint flat config. Defaults to `eslint.config.*` in the current directory. */
  config?: string
  /** Path of the Biome plugin to write. Defaults to `biome-eslint.js`. */
  outfile?: string
  /** Also run the ESLint rules that Biome implements itself. */
  keepBiomeRules?: boolean
}

const findConfig = () => {
  const path = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts']
    .map((extension) => `eslint.config.${extension}`)
    .find((name) => existsSync(name))
  if (!path) throw new Error('Could not find an eslint.config.* file in the current directory.')
  return path
}

type MaybePromise<T> = T | Promise<T>

type ConfigModule = {
  default: MaybePromise<Linter.Config | MaybePromise<Linter.Config>[]>
}

// ESLint waits for a promise of the whole config and for promises in its array.
const importConfig = async (path: string) => {
  const { default: config }: ConfigModule = await import(pathToFileURL(path).href)
  return Promise.all([await config].flat())
}

type LoadedConfig = Awaited<ReturnType<typeof recordReads<Linter.Config[]>>>

// Node.js runs a config only once, so later builds need what the first one read.
const loadedConfigs = new Map<string, Promise<LoadedConfig>>()
let lastLoad: Promise<unknown> = Promise.resolve()

const loadConfig = (path: string) => {
  const load = () => recordReads(dirname(path), () => importConfig(path))
  const loaded = loadedConfigs.get(path) ?? lastLoad.then(load, load)
  loadedConfigs.set(path, loaded)
  lastLoad = loaded
  return loaded
}

/**
 * Builds a Biome plugin that runs the rules of an ESLint flat config.
 *
 * Rules that Biome implements itself, rules that need type information and rules for other languages
 * are left out. The result lists them, along with the Node.js modules that bundled packages import, because calls to those
 * fail inside Biome.
 *
 * @example
 * const { biomeRules } = await buildPlugin({ config: 'eslint.config.js', outfile: 'biome-eslint.js' })
 */
export const buildPlugin = async ({
  config = findConfig(),
  outfile = 'biome-eslint.js',
  keepBiomeRules,
}: BuildPluginOptions = {}) => {
  const configPath = resolve(config)
  const outputDirectory = dirname(resolve(outfile))
  const { reads, result: eslintConfig } = await loadConfig(configPath)
  const classified = classifyRules(
    eslintConfig,
    keepBiomeRules ? new Map() : await findBiomeEquivalents(eslintConfig),
  )
  const disabledRules = [
    ...Object.keys(classified.biomeRules),
    ...classified.typeAwareRules,
    ...classified.otherFileRules,
  ]

  const nodeModules = await bundlePlugin({
    contents: `
      import config from ${JSON.stringify(configPath)}
      import { createEslintRule } from ${JSON.stringify(getRuntimePath('runtime'))}
      export { eslintLimit } from ${JSON.stringify(getRuntimePath('runtime'))}
      const configs = await Promise.all([await config].flat())
      export const eslint = createEslintRule(configs, ${JSON.stringify({ disabledRules })})`,
    coreRules: classified.rules,
    outfile: resolve(outfile),
    plugins: [omitDisabledRules(eslintConfig, classified.rules)],
    reads,
    resolveDir: dirname(configPath),
    root: relative(outputDirectory, dirname(configPath)) || '.',
  })

  return { ...classified, nodeModules, outfile }
}

export type BuildPluginResult = Awaited<ReturnType<typeof buildPlugin>>
