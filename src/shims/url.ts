import { createUnavailableError } from './unavailable'

// The bundle defines these globals before any module loads.
export const { URL, URLSearchParams } = globalThis

/** Only converts the URLs that bundled packages get from `import.meta.url` or `pathToFileURL`. */
export const fileURLToPath = (url: unknown) => {
  const text = String(url)
  // The path of another file depends on the operating system, which plugins cannot know.
  if (!text.startsWith('file:///node_modules/')) {
    throw createUnavailableError('node:url.fileURLToPath')
  }
  return decodeURIComponent(text.slice('file://'.length))
}

/** Only converts the paths that bundled packages get from `__filename` and `__dirname`. */
export const pathToFileURL = (path: string) => {
  if (!path.startsWith('/node_modules/')) throw createUnavailableError('node:url.pathToFileURL')
  return new URL(`file://${encodeURI(path)}`)
}
