import { dirname } from 'pathe'
import { resolveFromPlugin } from '../plugin-directory'
import { toFileUrl } from './url'

/** Returns the location of a module of the project, given relative to the plugin file. */
export const locateModule = (relativePath: string) => {
  const filename = resolveFromPlugin(relativePath)
  return { dirname: dirname(filename), filename, url: toFileUrl(filename) }
}
