// Measures how the rules of popular ESLint plugins behave inside Biome, and writes the result to
// docs/compatibility.md. Pass plugin names to measure only those again and keep the other results.
// Biome runs again only for plugins whose input changed. Pass --fresh to run it for all of them.
import { execFile, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { arch, cpus, platform, tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { lintArguments } from '../../src/lint-with-biome.ts'
import { compareRules, parseBiomeDiagnostics, toBiomePosition } from './compare.js'
import { renderReport } from './render.js'
import { runBiome } from './run-biome.js'
import { eslintVersions, plugins, projects, sharedPackages } from './targets.js'

const repository = join(import.meta.dirname, '../..')
const workspace = join(tmpdir(), 'biome-plugin-eslint-compatibility')
const extensions = { javascript: ['js', 'jsx'], typescript: ['ts', 'tsx'] }

const run = promisify(execFile)

const runNpm = async (directory, ...args) => {
  const { error, status, stderr, stdout } = spawnSync(`npm ${args.join(' ')}`, {
    cwd: directory,
    encoding: 'utf8',
    shell: true,
  })
  if (error || status !== 0) throw error ?? new Error(stderr)
  return stdout
}

const measure = async (task) => {
  const start = performance.now()
  const value = await task()
  return { time: performance.now() - start, value }
}

const packPackage = async () => {
  const output = await runNpm(
    repository,
    'pack',
    '--ignore-scripts',
    '--pack-destination',
    `"${workspace}"`,
  )
  return join(workspace, output.trim().split('\n').at(-1))
}

const installEslint = async (major, tarball, biomeVersion) => {
  const directory = join(workspace, `eslint-${major}`)
  await rm(join(directory, 'node_modules/biome-plugin-eslint'), { force: true, recursive: true })
  await mkdir(directory, { recursive: true })
  const dependencies = {
    ...sharedPackages,
    ...Object.fromEntries(
      plugins.filter(({ eslint }) => eslint === major).map(({ name, version }) => [name, version]),
    ),
    '@biomejs/biome': biomeVersion,
    'biome-plugin-eslint': `file:${tarball}`,
    eslint: eslintVersions[major],
  }
  await writeFile(join(directory, 'package.json'), JSON.stringify({ private: true, dependencies }))
  await runNpm(directory, 'install', '--no-audit', '--no-fund', '--no-package-lock')
  return directory
}

const downloadProject = async ({ commit, repository }) => {
  const directory = join(workspace, 'projects', commit)
  await mkdir(directory, { recursive: true })
  if ((await readdir(directory)).length > 0) return directory
  const response = await fetch(`https://codeload.github.com/${repository}/tar.gz/${commit}`)
  if (!response.ok) throw new Error(`Could not download ${repository}: ${response.status}`)
  const archive = `${directory}.tar.gz`
  await writeFile(archive, new Uint8Array(await response.arrayBuffer()))
  // Without `-m`, the files keep their old dates and Windows may clean them up as unused.
  await run('tar', ['-xzmf', `${commit}.tar.gz`, '-C', commit, '--strip-components=1'], {
    cwd: join(workspace, 'projects'),
  })
  return directory
}

const copySources = async (language, target) => {
  const matches = new RegExp(`\\.(${extensions[language].join('|')})$`)
  const copy = async (source, name) => {
    for (const path of await readdir(source, { recursive: true })) {
      if (matches.test(path)) await cp(join(source, path), join(target, name, path))
    }
  }
  await copy(join(import.meta.dirname, 'samples'), 'samples')
  for (const project of projects.filter((project) => project.language === language)) {
    const directory = await downloadProject(project)
    await copy(join(directory, project.directory), project.repository.split('/')[1])
  }
}

const createConfig = ({ language, name, namespace }, rules) => `
import * as pluginModule from ${JSON.stringify(name)}
${language === 'typescript' ? `import parser from '@typescript-eslint/parser'` : ''}

const plugin = pluginModule.default?.rules ? pluginModule.default : pluginModule

export default [{
  files: ${JSON.stringify(extensions[language].map((extension) => `**/*.${extension}`))},
  languageOptions: {
    ${language === 'typescript' ? 'parser,' : ''}
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
  linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
  plugins: { ${JSON.stringify(namespace)}: plugin },
  rules: ${JSON.stringify(Object.fromEntries(rules.map((rule) => [rule, 'error'])))},
  settings: { react: { version: '19.0' } },
}]
`

const selectRules = async ({ name, namespace }, install) => {
  const require = createRequire(join(install, 'package.json'))
  const { Linter } = require('eslint')
  const pluginModule = await import(pathToFileURL(require.resolve(name)).href)
  const plugin = pluginModule.default?.rules ? pluginModule.default : pluginModule
  const linter = new Linter()
  const getSkipReason = ([rule, { meta }]) => {
    if (meta?.docs?.requiresTypeChecking) return 'Needs type information'
    if (
      meta?.languages &&
      !meta.languages.some((language) => /^(\*|js\/(\*|js))$/.test(language))
    ) {
      return 'Not for JavaScript'
    }
    try {
      const rules = { [`${namespace}/${rule}`]: 'error' }
      linter.verify('', { plugins: { [namespace]: plugin }, rules })
    } catch {
      return 'Needs options'
    }
    return 'none'
  }
  const { none = [], ...skipped } = Object.groupBy(Object.entries(plugin.rules), getSkipReason)
  const toIds = (entries) => entries.map(([rule]) => `${namespace}/${rule}`)
  return {
    rules: toIds(none),
    skipped: Object.fromEntries(
      Object.entries(skipped).map(([reason, entries]) => [reason, toIds(entries)]),
    ),
  }
}

const lintWithNode = async (root) => {
  const { stdout, stderr } = await run(
    process.execPath,
    ['../../node_modules/eslint/bin/eslint.js', '--format', 'json', 'src'],
    { cwd: root, maxBuffer: 1024 ** 3 },
  ).catch((error) => error)
  if (!stdout) throw new Error(stderr)
  return JSON.parse(stdout).flatMap(({ filePath, messages, source }) =>
    messages.map(({ column, line, message, ruleId }) => ({
      path: relative(join(root, 'src'), filePath).replaceAll('\\', '/'),
      start: toBiomePosition(source, line, column),
      message,
      ruleId,
    })),
  )
}

/** Runs ESLint in Node.js, without the rules that fail there. */
const lintWithoutFailingRules = async (root, plugin, rules, failing = []) => {
  const remaining = rules.filter((rule) => !failing.includes(rule))
  await writeFile(join(root, 'eslint.config.js'), createConfig(plugin, remaining))
  try {
    const { time, value } = await measure(() => lintWithNode(root))
    return { expected: value, failing, nodeTime: time, rules: remaining }
  } catch (error) {
    const rule = /Rule: "([^"]+)"|while loading rule '([^']+)'/.exec(error.message)
    const ruleId = rule?.[1] ?? rule?.[2]
    if (!remaining.includes(ruleId)) throw error
    return lintWithoutFailingRules(root, plugin, rules, [...failing, ruleId])
  }
}

const hashBiomeInput = async (root, threads) => {
  const hash = createHash('sha256')
  hash.update(JSON.stringify([biomeVersion, lintArguments, threads]))
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  const paths = entries
    .filter((entry) => entry.isFile())
    .map(({ name, parentPath }) => join(parentPath, name))
  for (const path of paths.sort()) {
    const contents = await readFile(path)
    hash.update(JSON.stringify([relative(root, path), contents.length])).update(contents)
  }
  return hash.digest('hex')
}

const readJson = async (path) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

/** Runs Biome, or returns its previous output if nothing that it reads has changed. */
const runBiomeIfChanged = async (root, { namespace, threads }) => {
  const path = join(biomeRunsDirectory, `${namespace}.json`)
  const input = await hashBiomeInput(root, threads)
  const previous = fresh ? undefined : await readJson(path)
  if (previous?.input === input) return previous
  const output = { input, ...(await runBiome(root, threads)) }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(output))
  return output
}

const measurePlugin = async (plugin, install) => {
  const root = join(install, 'projects', plugin.namespace)
  await rm(root, { force: true, recursive: true })
  await copySources(plugin.language, join(root, 'src'))
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'sample', type: 'module' }))
  await writeFile(
    join(root, 'biome.json'),
    JSON.stringify({ root: true, files: { maxSize: 10_000_000 }, plugins: ['./biome-eslint.js'] }),
  )

  const selected = await selectRules(plugin, install)
  const node = await lintWithoutFailingRules(root, plugin, selected.rules)
  const result = {
    plugin,
    eslintVersion: eslintVersions[plugin.eslint],
    fileErrors: [],
    nodeTime: node.nodeTime,
    rules: [],
    skipped: { ...selected.skipped, 'Fails in Node.js too': node.failing },
  }
  try {
    await run(
      process.execPath,
      ['../../node_modules/biome-plugin-eslint/dist/cli.mjs', '--keep-biome-rules'],
      { cwd: root },
    )
    const { diagnostics, memory, time } = await runBiomeIfChanged(root, plugin)
    const biome = parseBiomeDiagnostics(diagnostics, node.expected)
    await writeFile(
      join(root, 'diagnostics.json'),
      JSON.stringify({ expected: node.expected, actual: diagnostics }),
    )
    return {
      ...result,
      biomeMemory: memory,
      biomeTime: time,
      fileErrors: [...biome.fileErrors],
      rules: compareRules({ rules: node.rules, expected: node.expected, biome }),
    }
  } catch (error) {
    return {
      ...result,
      failure: String(error.stderr || error.message)
        .trim()
        .split('\n')[0]
        .replace(/^.*\[ERROR\] /, '')
        .replaceAll(join(root, '/'), ''),
    }
  }
}

const {
  positionals: names,
  values: { fresh },
} = parseArgs({ allowPositionals: true, options: { fresh: { type: 'boolean' } } })
const selectedPlugins = plugins.filter(
  ({ name, namespace }) => names.length === 0 || names.includes(name) || names.includes(namespace),
)
const { devDependencies } = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'))
const biomeVersion = devDependencies['@biomejs/biome']

await mkdir(workspace, { recursive: true })
const tarball = await packPackage()
const installs = new Map()
for (const major of new Set(selectedPlugins.map(({ eslint }) => eslint))) {
  installs.set(major, await installEslint(major, tarball, biomeVersion))
}

const biomeRunsDirectory = join(workspace, 'biome-runs')
const resultsDirectory = join(workspace, 'results')
await mkdir(resultsDirectory, { recursive: true })
const getResultPath = ({ namespace }) => join(resultsDirectory, `${namespace}.json`)
for (const plugin of selectedPlugins) {
  const { time, value } = await measure(() => measurePlugin(plugin, installs.get(plugin.eslint)))
  console.error(`${plugin.name}: ${value.failure ?? 'measured'} (${Math.round(time / 1000)} s)`)
  await writeFile(getResultPath(plugin), JSON.stringify(value))
}

const results = await Promise.all(
  plugins.map(async (plugin) => JSON.parse(await readFile(getResultPath(plugin), 'utf8'))),
)
const report = renderReport({
  projects,
  results,
  versions: {
    biome: biomeVersion,
    node: process.versions.node,
    system: `${platform()} ${arch()} with ${cpus().length} CPUs`,
  },
})
await mkdir(join(repository, 'docs'), { recursive: true })
await writeFile(join(repository, 'docs/compatibility.md'), report)
