import { basename, dirname, resolve } from 'pathe'
import { resolveFromPlugin } from '../plugin-directory'
import type { FileRead } from '../record-reads'
import { cwd } from './process'
import { createUnavailableError } from './unavailable'
import { fileURLToPath } from './url'

/** What the config read during the build, by path relative to the plugin file. */
declare const ESLINT_READS: Record<string, FileRead>

const packagedFiles = new Map<string, string>()
const packagedDirectories = new Map<string, Set<string>>()

const configReads = new Map(
  Object.entries(ESLINT_READS).map(([path, read]) => [resolveFromPlugin(path), read]),
)

const toPath = (path: unknown) => {
  const text = String(path)
  return resolve(cwd(), text.startsWith('file:') ? fileURLToPath(text) : text)
}

const createMissingError = (operation: string, path: string) =>
  Object.assign(new Error(`ENOENT: no such file or directory, ${operation} '${path}'`), {
    code: 'ENOENT',
  })

/** Makes `contents` available to `readFileSync()`. Bundled packages call it for their own files. */
export const addPackagedFile = (path: string, contents: string) => {
  packagedFiles.set(path, contents)
}

/** Lets `existsSync()` answer for the direct children of the directory. */
export const addPackagedDirectory = (path: string, names: string[]) => {
  packagedDirectories.set(path, new Set(names))
}

export const readFileSync = (path: unknown) => {
  const file = toPath(path)
  const contents = packagedFiles.get(file) ?? configReads.get(file)?.text
  if (contents === null) throw createMissingError('open', file)
  if (contents === undefined) throw createUnavailableError('node:fs.readFileSync')
  return contents
}

export const readdirSync = (path: unknown, options?: unknown) => {
  const names = configReads.get(toPath(path))?.names
  // The entries that `withFileTypes` asks for are not recorded.
  if (!names || (options instanceof Object && 'withFileTypes' in options)) {
    throw createUnavailableError('node:fs.readdirSync')
  }
  return [...names]
}

export const existsSync = (path: unknown) => {
  const file = toPath(path)
  if (packagedFiles.has(file)) return true
  const names = packagedDirectories.get(dirname(file))
  if (names) return names.has(basename(file))
  const read = configReads.get(file)
  if (read?.exists !== undefined) return read.exists
  if (typeof read?.text === 'string' || read?.names) return true
  throw createUnavailableError('node:fs.existsSync')
}
