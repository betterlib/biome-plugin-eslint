import { dirname, join } from 'pathe'
import { readFileSync } from './fs'
import { createUnavailableError } from './unavailable'
import { fileURLToPath } from './url'

/** Only loads the JSON files that a package bundles of its own. esbuild bundles other modules. */
export const createRequire = (from: unknown) => {
  if (from === undefined) throw createUnavailableError('node:module.createRequire')
  const path = String(from)
  const directory = dirname(path.startsWith('file:') ? fileURLToPath(path) : path)
  const load = (id: string): unknown => {
    if (!/^\.{1,2}\/.*\.json$/.test(id))
      throw createUnavailableError(`require(${JSON.stringify(id)})`)
    return JSON.parse(readFileSync(join(directory, id)))
  }
  const resolve = (id: string) => {
    throw createUnavailableError(`require.resolve(${JSON.stringify(id)})`)
  }
  return Object.assign(load, { resolve })
}
