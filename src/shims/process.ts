import { getPluginPath, resolveFromPlugin } from '../plugin-directory'

/** Directory of the ESLint config relative to the plugin file, defined by `bundlePlugin()`. */
declare const ESLINT_ROOT: string

const isWindows = getPluginPath().includes('\\')
const root = resolveFromPlugin(ESLINT_ROOT)
const nativeRoot = isWindows ? root.replaceAll('/', '\\') : root

// Libraries take `nextTick` and `versions.node` as proof of running in Node.js, so they are missing.
export const argv: string[] = []
export const cwd = () => nativeRoot
export const env: Record<string, string | undefined> = {}
export const platform = isWindows ? 'win32' : 'linux'
export const versions = {}

export default { argv, cwd, env, platform, versions }
