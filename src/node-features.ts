import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import type { Plugin } from 'esbuild'
import { getRuntimePath } from './runtime-path'

const require = createRequire(import.meta.url)

const toPosix = (path: string) => path.replaceAll('\\', '/')

const parsePackagePath = (path: string) => {
  const match = /^(.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+))(.*)$/.exec(path)
  return match && { root: match[1], name: toPosix(match[2]), subpath: toPosix(match[3]) }
}

// These implement only some functions. The others throw when they are called.
const partialShims = new Map([
  ['node:assert', 'shims/assert'],
  ['node:assert/strict', 'shims/assert-strict'],
  ['node:fs', 'shims/fs'],
  ['node:os', 'shims/os'],
  ['node:util', 'shims/util'],
  ['node:util/types', 'shims/util-types'],
])

const createNodeModule = (id: string) => {
  const functionNames = Object.entries(Object.getOwnPropertyDescriptors(require(id)))
    .filter(([, { value }]) => typeof value === 'function')
    .map(([name]) => name)
  const shim = partialShims.get(id)
  return `
    const shim = ${shim ? `require(${JSON.stringify(getRuntimePath(shim))})` : '{}'}
    const unavailable = (name) => () => {
      throw new Error(name + " is not available in Biome plugins.")
    }
    const callModule = shim.default ?? unavailable(${JSON.stringify(id)})
    module.exports = function (...args) { return callModule(...args) }
    for (const name of ${JSON.stringify(functionNames)}) {
      Object.defineProperty(module.exports, name, {
        enumerable: true,
        value: shim[name] ?? unavailable(${JSON.stringify(`${id}.`)} + name),
      })
    }
    ${id === 'node:module' ? `module.exports.builtinModules = ${JSON.stringify(builtinModules)}` : ''}`
}

/** Replaces Node.js modules, and reports the imports of modules that mostly do not work. */
export const nodeModules = (onUnavailable: (importer: string, id: string) => void): Plugin => ({
  name: 'node-modules',
  setup: ({ onLoad, onResolve }) => {
    // pathe needs nothing from Node.js and accepts the paths of every platform.
    onResolve({ filter: /^(node:)?path(\/(posix|win32))?$/ }, () => ({
      path: require.resolve('pathe'),
    }))
    onResolve({ filter: /^(node:)?process$/ }, () => ({ path: getRuntimePath('shims/process') }))

    const names = builtinModules
      .filter((id) => !id.startsWith('_'))
      .map((id) => id.replace(/^node:/, ''))
    onResolve({ filter: new RegExp(`^(node:)?(${names.join('|')})$`) }, ({ importer, path }) => {
      const id = `node:${path.replace(/^node:/, '')}`
      if (!/^node:(assert|module)\b/.test(id)) {
        onUnavailable(parsePackagePath(importer)?.name ?? importer, id)
      }
      return { namespace: 'node-module', path: id }
    })
    onLoad({ filter: /.*/, namespace: 'node-module' }, ({ path }) => ({
      contents: createNodeModule(path),
      resolveDir: dirname(getRuntimePath('runtime')),
    }))
  },
})

const UNAVAILABLE_TYPESCRIPT = 'typescript (not available in Biome plugins)'

/** Makes `require()` of a package that is not installed throw when it is called, as in Node.js. */
export const missingPackages: Plugin = {
  name: 'missing-packages',
  setup: ({ onLoad, onResolve, resolve }) => {
    onResolve({ filter: /^[^./]/ }, async ({ path, ...options }) => {
      const isStatic = options.kind !== 'require-call' && options.kind !== 'dynamic-import'
      if (isStatic || isAbsolute(path) || options.pluginData === missingPackages) return undefined
      const { importer, kind, namespace, resolveDir } = options
      const result = await resolve(path, {
        importer,
        kind,
        namespace,
        pluginData: missingPackages,
        resolveDir,
      })
      return result.errors.length > 0 ? { namespace: 'missing-package', path } : undefined
    })
    onLoad({ filter: /.*/, namespace: 'missing-package' }, ({ path }) => ({
      contents: `
        const error = new Error(${JSON.stringify(`Cannot find module '${path}'`)})
        throw Object.assign(error, { code: "MODULE_NOT_FOUND" })`,
    }))
  },
}

/**
 * Replaces the functions that `createRequire()` returns with `require`, which esbuild can bundle.
 *
 * @example
 * inlineCreateRequire("const load = createRequire(import.meta.url)\nload('./a.js')")
 * // => "\nrequire('./a.js')"
 */
export const inlineCreateRequire = (source: string) => {
  const created = String.raw`(?:[\w$]+\.)?createRequire\(import\.meta\.(?:url|filename)\)`
  const declaration = new RegExp(
    String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*${created}(?!\s*\()\s*;?`,
    'g',
  )
  const names = Array.from(source.matchAll(declaration), ([, name]) => name.replaceAll('$', '\\$'))
  const calls = [created, ...names.map((name) => String.raw`(?<![.\w$])${name}`)].join('|')
  return (
    source
      .replace(declaration, '')
      // Packages load TypeScript like this to read types, which Biome does not provide to plugins.
      .replace(
        new RegExp(String.raw`(?:${calls})\(\s*(['"])typescript\1\s*\)`, 'g'),
        `require('${UNAVAILABLE_TYPESCRIPT}')`,
      )
      .replace(new RegExp(String.raw`(?:${calls})\(`, 'g'), 'require(')
  )
}

// Lets a package read its own package.json, which is the only file that is known to be needed.
const embedManifest = async (path: string, source: string) => {
  const location = parsePackagePath(path)
  const manifest = location && join(location.root, 'package.json')
  if (!manifest || !source.includes('import.meta.dirname') || !existsSync(manifest)) return source
  const root = `/node_modules/${location.name}`
  const directory = `${root}${location.subpath.replace(/\/[^/]*$/, '')}`
  const file = [`${root}/package.json`, await readFile(manifest, 'utf8')]
  return `
    import { addPackagedFile } from ${JSON.stringify(getRuntimePath('shims/fs'))}
    addPackagedFile(...${JSON.stringify(file)})
    ${source.replaceAll('import.meta.dirname', JSON.stringify(directory))}`
}

/** Replaces the uses of `import.meta` that need the installed files of a package. */
export const installedFiles: Plugin = {
  name: 'installed-files',
  setup: ({ onLoad }) => {
    onLoad({ filter: /\.[cm]?[jt]s$/, namespace: 'file' }, async ({ path }) => {
      const source = await readFile(path, 'utf8')
      if (!source.includes('import.meta.')) return undefined
      return { contents: await embedManifest(path, inlineCreateRequire(source)), loader: 'default' }
    })
  },
}
