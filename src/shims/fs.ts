import { basename, dirname, normalize } from 'pathe'
import { createUnavailableError } from './unavailable'

const packagedFiles = new Map<string, string>()
const packagedDirectories = new Map<string, Set<string>>()

/** Makes `contents` available to `readFileSync()`. Bundled packages call it for their own files. */
export const addPackagedFile = (path: string, contents: string) => {
  packagedFiles.set(path, contents)
}

/** Lets `existsSync()` answer for the direct children of the directory. */
export const addPackagedDirectory = (path: string, names: string[]) => {
  packagedDirectories.set(path, new Set(names))
}

export const readFileSync = (path: unknown) => {
  const contents = packagedFiles.get(normalize(String(path)))
  if (contents === undefined) throw createUnavailableError('node:fs.readFileSync')
  return contents
}

export const existsSync = (path: unknown) => {
  const file = normalize(String(path))
  if (packagedFiles.has(file)) return true
  const names = packagedDirectories.get(dirname(file))
  if (!names) throw createUnavailableError('node:fs.existsSync')
  return names.has(basename(file))
}
