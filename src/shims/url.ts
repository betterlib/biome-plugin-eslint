import { createUnavailableError } from './unavailable'

// The bundle defines these globals before any module loads.
export const { URL, URLSearchParams } = globalThis

/** Only converts the URLs that bundled packages get from `import.meta.url`. */
export const fileURLToPath = (url: unknown) => {
  const text = String(url)
  // The path of another file depends on the operating system, which plugins cannot know.
  if (!text.startsWith('file:///node_modules/')) {
    throw createUnavailableError('node:url.fileURLToPath')
  }
  return decodeURIComponent(text.slice('file://'.length))
}
