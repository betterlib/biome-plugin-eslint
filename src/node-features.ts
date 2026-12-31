import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { builtinModules, createRequire, isBuiltin } from 'node:module'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin } from 'esbuild'
import { getRuntimePath } from './runtime-path'

const require = createRequire(import.meta.url)

const ownDirectory = dirname(getRuntimePath('runtime'))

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
  ['node:module', 'shims/module'],
  ['node:net', 'shims/net'],
  ['node:os', 'shims/os'],
  ['node:url', 'shims/url'],
  ['node:util', 'shims/util'],
  ['node:util/types', 'shims/util-types'],
])

// Older versions of Node.js do not list the modules that need the `node:` prefix.
const builtinNames = [...builtinModules, 'sea', 'sqlite', 'test', 'test/reporters']
  .flatMap((name) => [name, `node:${name}`])
  .filter((name) => isBuiltin(name))

const createNodeModule = (id: string) => {
  const nodeModule = require(id)
  const functionNames = Object.entries(Object.getOwnPropertyDescriptors(nodeModule))
    .filter(([, { value }]) => typeof value === 'function')
    .map(([name]) => name)
  // Libraries read functions from `fs.promises` when they load, even if they never call them.
  const promiseNames = Object.keys(nodeModule.promises ?? {})
  const shim = partialShims.get(id)
  return `
    const { createUnavailableError } = require(${JSON.stringify(getRuntimePath('shims/unavailable'))})
    let shim = ${shim ? `require(${JSON.stringify(getRuntimePath(shim))})` : '{}'}
    const unavailable = (name) => () => {
      throw createUnavailableError(name)
    }
    ${id === 'node:module' ? `shim = { ...shim, isBuiltin: (name) => ${JSON.stringify(builtinNames)}.includes(name) }` : ''}
    const callModule = shim.default ?? unavailable(${JSON.stringify(id)})
    module.exports = function (...args) { return callModule(...args) }
    for (const name of ${JSON.stringify(functionNames)}) {
      Object.defineProperty(module.exports, name, {
        enumerable: true,
        value: shim[name] ?? unavailable(${JSON.stringify(`${id}.`)} + name),
      })
    }
    if (${promiseNames.length > 0}) {
      module.exports.promises = Object.fromEntries(
        ${JSON.stringify(promiseNames)}.map((name) => [name, unavailable(${JSON.stringify(`${id}.promises.`)} + name)]),
      )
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

// The names that a module exports in Node.js. The config has already loaded it there.
const getExportNames = async (path: string) =>
  Object.keys(await import(pathToFileURL(path).href)).filter((key) => key !== 'default')

/** Creates a module like the one at `path`, of which every export throws when it is used. */
const createUnavailableModule = async (path: string, name: string) => `
  import { createUnavailableError } from ${JSON.stringify(getRuntimePath('shims/unavailable'))}
  const unavailable = function () { throw createUnavailableError(${JSON.stringify(name)}) }
  export { ${(await getExportNames(path)).map((key) => `unavailable as ${JSON.stringify(key)}`).join(', ')} }`

// Modules that napi-rs generates throw when they load without their native addon.
const isNativeBinding = async (path: string, source: string) => {
  const root = parsePackagePath(path)?.root
  if (!root || !/\brequire\(\s*(['"])[^'"]+\.node\1\s*\)/.test(source)) return false
  return 'napi' in JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
}

/**
 * Lets the bundle contain packages that need a package or native addon that it cannot contain.
 *
 * `require()` of a package that is not installed throws when it is called, as in Node.js. If the
 * browser version of a package imports one, everything that the package exports throws when used.
 */
export const missingPackages: Plugin = {
  name: 'missing-packages',
  setup: ({ onLoad, onResolve, resolve }) => {
    // eslint-plugin-vue only uses TypeScript to read types, but it would make up most of the bundle.
    onResolve({ filter: /^typescript$/ }, ({ importer }) =>
      parsePackagePath(importer)?.name === 'eslint-plugin-vue'
        ? { namespace: 'missing-package', path: UNAVAILABLE_TYPESCRIPT }
        : undefined,
    )
    onResolve({ filter: /^[^./]/ }, async ({ path, ...options }) => {
      if (isAbsolute(path) || options.pluginData === missingPackages) return undefined
      const { importer, kind, namespace, resolveDir } = options
      const isStatic = kind !== 'require-call' && kind !== 'dynamic-import'
      const importingPackage = parsePackagePath(importer)
      if (isStatic && !importingPackage) return undefined
      const result = await resolve(path, {
        importer,
        kind,
        namespace,
        pluginData: missingPackages,
        resolveDir,
      })
      if (result.errors.length === 0) return undefined
      if (!isStatic) return { namespace: 'missing-package', path }
      const pluginData = { importer, name: importingPackage?.name }
      return { namespace: 'unavailable-package', path, pluginData }
    })
    onLoad({ filter: /.*/, namespace: 'missing-package' }, ({ path }) => ({
      contents: `
        const error = new Error(${JSON.stringify(`Cannot find module '${path}'`)})
        throw Object.assign(error, { code: "MODULE_NOT_FOUND" })`,
    }))
    onLoad({ filter: /.*/, namespace: 'unavailable-package' }, async ({ pluginData }) => {
      const { importer, name } = pluginData as { importer: string; name: string }
      return {
        contents: await createUnavailableModule(createRequire(importer).resolve(name), name),
        resolveDir: dirname(getRuntimePath('runtime')),
      }
    })
    onLoad({ filter: /\.node$/ }, ({ path }) => ({
      contents: `
        const { createUnavailableError } = require(${JSON.stringify(getRuntimePath('shims/unavailable'))})
        throw createUnavailableError(${JSON.stringify(basename(path))})`,
      resolveDir: dirname(getRuntimePath('runtime')),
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
  const created = String.raw`(?:[\w$]+\.)?createRequire\(import\.meta\.(?:url|filename)\)(?!\s*\.\s*cache\b)`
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

/** Name of the function that esbuild replaces `require.resolve` with. */
export const RESOLVE_FUNCTION = '__resolvePackage'

/**
 * Defines the function that replaces `require.resolve` in a module. It knows the files that the
 * module passes to it, and the packages that the module passes to any function by name, because some
 * modules wrap `require.resolve`.
 */
export const defineRequireResolve = (path: string, source: string) => {
  if (!/\brequire\.resolve\b/.test(source)) return source
  const { resolve } = createRequire(path)
  const packages = source.matchAll(/[\w$]\(\s*(['"])((?:@[\w.-]+\/)?[a-z\d][\w.-]*)\1\s*[,)]/g)
  const files = source.matchAll(/\brequire\.resolve\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)
  const names = new Set(Array.from([...packages, ...files], ([, , name]) => name))
  const paths = Array.from(names, (name) => {
    try {
      return [name, resolve(name)]
    } catch {
      return [name, null]
    }
  })
  // A function declaration works before the line it is on, so the positions in the module stay.
  return `${source}
    function ${RESOLVE_FUNCTION}(name) {
      const path = new Map(${JSON.stringify(paths)}).get(name)
      if (path) return path
      if (path === undefined) {
        const { createUnavailableError } = require(${JSON.stringify(getRuntimePath('shims/unavailable'))})
        throw createUnavailableError("require.resolve(" + JSON.stringify(name) + ")")
      }
      throw Object.assign(new Error("Cannot find module '" + name + "'"), { code: "MODULE_NOT_FOUND" })
    }`
}

/** Replaces hermes-parser, which needs WebAssembly, with the parser that Babel uses by default. */
export const babelInsteadOfHermes: Plugin = {
  name: 'babel-instead-of-hermes',
  setup: ({ onLoad, onResolve, resolve }) => {
    onResolve({ filter: /^hermes-parser$/ }, async ({ importer, kind, resolveDir }) => {
      const { errors, path } = await resolve('@babel/parser', { importer, kind, resolveDir })
      return errors.length > 0 ? undefined : { namespace: 'hermes-parser', path }
    })
    onLoad({ filter: /.*/, namespace: 'hermes-parser' }, ({ path }) => ({
      contents: `
        const { parse } = require(${JSON.stringify(path)})
        const { createUnavailableError } = require(${JSON.stringify(getRuntimePath('shims/unavailable'))})
        exports.parse = (code, { babel, sourceType }) => {
          if (!babel) throw createUnavailableError("hermes-parser")
          // hermes-parser does not put the file name into the nodes, where messages would show it.
          return parse(code, { plugins: ["flow", "jsx"], sourceType })
        }`,
      resolveDir: dirname(path),
    }))
  },
}

/** Names of the variables that esbuild replaces these expressions with. */
export const MODULE_LOCATION = {
  __dirname: '__moduleDirname',
  __filename: '__moduleFilename',
  'import.meta.dirname': '__moduleDirname',
  'import.meta.filename': '__moduleFilename',
  'import.meta.url': '__moduleUrl',
}

const usesImportMeta = (source: string) => /\bimport\.meta\.(dirname|filename|url)\b/.test(source)

// Rules also mention these names in quotes.
const usesCommonJsLocation = (source: string) =>
  /(?<![\w$.'"`])__(dirname|filename)\b(?!['"`])/.test(source)

// A package can read its package.json, and check which files are next to a module. No other files are
// known to be needed.
const embedPackageFiles = async (path: string, source: string) => {
  const location = parsePackagePath(path)
  const manifest = location && join(location.root, 'package.json')
  const isEsModule = usesImportMeta(source)
  if (!manifest || !(isEsModule || usesCommonJsLocation(source)) || !existsSync(manifest)) {
    return source
  }
  const root = `/node_modules/${location.name}`
  const filename = root + location.subpath
  const directory = filename.replace(/\/[^/]*$/, '')
  const file = [`${root}/package.json`, await readFile(manifest, 'utf8')]
  const names = await readdir(dirname(path))
  const functions = '{ addPackagedDirectory, addPackagedFile }'
  const shim = JSON.stringify(getRuntimePath('shims/fs'))
  // An `import` would turn a CommonJS module into an ES module.
  return `
    ${isEsModule ? `import ${functions} from ${shim}` : `const ${functions} = require(${shim})`}
    addPackagedFile(...${JSON.stringify(file)})
    addPackagedDirectory(${JSON.stringify(directory)}, ${JSON.stringify(names)})
    const ${MODULE_LOCATION['import.meta.dirname']} = ${JSON.stringify(directory)}
    const ${MODULE_LOCATION['import.meta.filename']} = ${JSON.stringify(filename)}
    const ${MODULE_LOCATION['import.meta.url']} = ${JSON.stringify(`file://${encodeURI(filename)}`)}
    ${source}`
}

/**
 * Prepares a module of the project, such as the config, so that it works like during the build.
 *
 * The module gets its real location, which the plugin finds relative to its own file.
 */
export const defineProjectModule = (path: string, source: string, outputDirectory: string) => {
  // The modules of this package mention the names below, and the code added here needs them.
  if (path.startsWith(ownDirectory)) return source
  // Packages always run in production mode, but the project gets the variable from the build.
  const prepared = inlineCreateRequire(source).replace(
    /(?<![\w$.])process\.env\.NODE_ENV\b/g,
    'globalThis.process.env.NODE_ENV',
  )
  const isEsModule = usesImportMeta(prepared)
  if (!isEsModule && !usesCommonJsLocation(prepared)) return prepared
  const shim = JSON.stringify(getRuntimePath('shims/project-module'))
  const location = JSON.stringify(toPosix(relative(outputDirectory, path)))
  // An `import` would turn a CommonJS module into an ES module.
  return `
    ${isEsModule ? `import { locateModule } from ${shim}` : `const { locateModule } = require(${shim})`}
    const {
      dirname: ${MODULE_LOCATION['import.meta.dirname']},
      filename: ${MODULE_LOCATION['import.meta.filename']},
      url: ${MODULE_LOCATION['import.meta.url']},
    } = locateModule(${location})
    ${prepared}`
}

/** Lets the modules of packages and of the project find files. */
export const moduleLocations = (outputDirectory: string): Plugin => ({
  name: 'module-locations',
  setup: ({ onLoad }) => {
    onLoad({ filter: /\.[cm]?[jt]s$/, namespace: 'file' }, async ({ path }) => {
      const source = await readFile(path, 'utf8')
      if (await isNativeBinding(path, source)) {
        const contents = await createUnavailableModule(path, parsePackagePath(path)?.name ?? path)
        return { contents, resolveDir: dirname(path) }
      }
      const located = parsePackagePath(path)
        ? await embedPackageFiles(
            path,
            usesImportMeta(source) ? inlineCreateRequire(source) : source,
          )
        : defineProjectModule(path, source, outputDirectory)
      const contents = defineRequireResolve(path, located)
      return contents === source ? undefined : { contents, loader: 'default' }
    })
  },
})
