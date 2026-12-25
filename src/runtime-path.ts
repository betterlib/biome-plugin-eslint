import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Path of a sibling module that runs inside Biome, as `.ts` in the source and `.mjs` in the build. */
export const getRuntimePath = (name: string) =>
  fileURLToPath(new URL(`./${name}${extname(import.meta.url)}`, import.meta.url))
