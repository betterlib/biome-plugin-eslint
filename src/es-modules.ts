import { readFile } from 'node:fs/promises'
import { dirname, resolve as resolvePath } from 'node:path'
import { build, type Plugin, type StdinOptions } from 'esbuild'
import { defineProjectModule, defineRequireResolve } from './node-features'

const SUFFIX = '.esm.mjs'

/** Returns the path of the real file for a path that `esModules()` made up. */
export const toSourcePath = (path: string) =>
  path.endsWith(SUFFIX) ? path.slice(0, -SUFFIX.length) : path

/** Lists the modules of the project that `stdin` imports, without those of packages. */
export const findProjectModules = async (stdin: StdinOptions) => {
  const directory = process.cwd()
  const { metafile } = await build({
    // esbuild otherwise keeps using the directory in which it was loaded.
    absWorkingDir: directory,
    bundle: true,
    format: 'esm',
    logLevel: 'silent',
    metafile: true,
    packages: 'external',
    platform: 'node',
    stdin,
    write: false,
  })
  return Object.entries(metafile.inputs)
    .filter(([path]) => path !== '<stdin>')
    .map(([path, { format }]) => ({ format, path: resolvePath(directory, path) }))
}

type ProjectModule = Awaited<ReturnType<typeof findProjectModules>>[number]

/**
 * Makes the default import of a CommonJS package its `module.exports`, as in Node.js.
 *
 * esbuild only does that for files that are ES modules by their extension or `package.json`. Node.js
 * also detects them by their syntax, so this gives such files another extension.
 */
export const esModules = (projectModules: ProjectModule[], outputDirectory: string): Plugin => {
  const paths = new Set(
    projectModules
      .filter(({ format, path }) => format === 'esm' && /\.[jt]s$/.test(path))
      .map(({ path }) => path),
  )
  const plugin: Plugin = {
    name: 'es-modules',
    setup: ({ onLoad, onResolve, resolve }) => {
      onResolve({ filter: /^\.{0,2}\/|^[a-z]:/i }, async ({ path, ...options }) => {
        if (options.pluginData === plugin) return undefined
        const { importer, kind, namespace, resolveDir } = options
        const result = await resolve(path, {
          importer,
          kind,
          namespace,
          pluginData: plugin,
          resolveDir,
        })
        return paths.has(result.path) ? { path: result.path + SUFFIX } : undefined
      })
      onLoad({ filter: /\.esm\.mjs$/ }, async ({ path }) => {
        const sourcePath = toSourcePath(path)
        const source = await readFile(sourcePath, 'utf8')
        const contents = defineProjectModule(sourcePath, source, outputDirectory)
        return {
          contents: defineRequireResolve(sourcePath, contents),
          loader: sourcePath.endsWith('.ts') ? 'ts' : 'js',
          resolveDir: dirname(sourcePath),
        }
      })
    },
  }
  return plugin
}
