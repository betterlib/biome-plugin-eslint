import { resolve } from 'pathe'
import { cwd } from './process'
import { createUnavailableError } from './unavailable'

// The bundle defines these globals before any module loads.
export const { URL, URLSearchParams } = globalThis

/** Returns paths with slashes on every system, like the other replacements of Node.js modules. */
export const fileURLToPath = (url: unknown) => {
  const text = String(url)
  if (!text.startsWith('file:///')) throw createUnavailableError('node:url.fileURLToPath')
  return decodeURIComponent(text.slice('file://'.length)).replace(/^\/(?=[a-z]:)/i, '')
}

/** Returns the URL as text. Unlike the class, this does not need the large data for parsing URLs. */
export const toFileUrl = (path: string) => {
  const absolute = resolve(cwd(), path)
  const encoded = encodeURI(absolute).replaceAll('?', '%3F').replaceAll('#', '%23')
  return absolute.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`
}

export const pathToFileURL = (path: string) => new URL(toFileUrl(path))
