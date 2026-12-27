import { getPluginPath, resolveFromPlugin } from '../plugin-directory'

/** Directory of the ESLint config relative to the plugin file, defined by `bundlePlugin()`. */
declare const ESLINT_ROOT: string

/** The environment variables that the config names, with their values during the build. */
declare const ESLINT_ENV: Record<string, string | undefined>

const isWindows = getPluginPath().includes('\\')
const root = resolveFromPlugin(ESLINT_ROOT)

// Libraries take `nextTick` and `versions.node` as proof of running in Node.js, so they are missing.
export const argv: string[] = []
export const cwd = () => root
export const env: Record<string, string | undefined> = { ...ESLINT_ENV }
export const platform = isWindows ? 'win32' : 'linux'
export const versions = {}

export default { argv, cwd, env, platform, versions }
