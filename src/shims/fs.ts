import { normalize } from 'pathe'

const packagedFiles = new Map<string, string>()

/** Makes `contents` available to `readFileSync()`. Bundled packages call it for their own files. */
export const addPackagedFile = (path: string, contents: string) => {
  packagedFiles.set(path, contents)
}

export const readFileSync = (path: unknown) => {
  const contents = packagedFiles.get(normalize(String(path)))
  if (contents === undefined) {
    throw new Error('node:fs.readFileSync is not available in Biome plugins.')
  }
  return contents
}
