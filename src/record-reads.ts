import fs from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** What a config learned about a path. `text` is `null` if it could not be read. */
export type FileRead = { exists?: boolean; names?: string[]; text?: string | null }

const { cache } = createRequire(import.meta.url)

// The plugin finds the files of packages itself. Files such as `.env` often contain secrets, which
// must not end up in the plugin.
const isExcluded = (path: string) =>
  /[\\/]node_modules[\\/]/.test(path) || /^\.env(\.|$)/.test(basename(path)) || path in cache

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/**
 * Calls `load` and returns what it read with the synchronous functions of `node:fs`, by path.
 * Relative paths count from `root`, which is the working directory inside Biome.
 *
 * It replaces the functions meanwhile, so only one call can run at a time.
 */
export const recordReads = async <Result>(root: string, load: () => Promise<Result>) => {
  const reads = new Map<string, FileRead>()
  const { existsSync, readdirSync, readFileSync } = fs

  const record = (path: unknown, read: FileRead) => {
    if (typeof path !== 'string' && !(path instanceof URL)) return
    const key = resolve(root, path instanceof URL ? fileURLToPath(path) : path)
    reads.set(key, { ...reads.get(key), ...read })
  }
  const replace = <Name extends 'existsSync' | 'readdirSync' | 'readFileSync'>(
    name: Name,
    original: (typeof fs)[Name],
    toRead: (result: unknown) => FileRead,
    failed?: FileRead,
  ) => {
    const replacement = (...args: unknown[]) => {
      try {
        const result: unknown = Reflect.apply(original, fs, args)
        record(args[0], toRead(result))
        return result
      } catch (error) {
        if (failed) record(args[0], failed)
        throw error
      }
    }
    Object.assign(fs, { [name]: replacement })
  }

  replace('existsSync', existsSync, (exists) => ({ exists: exists === true }))
  replace('readdirSync', readdirSync, (names) => (isStrings(names) ? { names } : {}))
  replace('readFileSync', readFileSync, (contents) => ({ text: String(contents) }), { text: null })
  syncBuiltinESMExports()
  try {
    const result = await load()
    return { reads: new Map([...reads].filter(([path]) => !isExcluded(path))), result }
  } finally {
    Object.assign(fs, { existsSync, readdirSync, readFileSync })
    syncBuiltinESMExports()
  }
}
