// The engine has no `import.meta.url`, so an error's stack is the only source of the plugin's path.
const getPluginPath = () => {
  const path = /\((.+):\d+:\d+\)/.exec(String(new Error().stack))?.[1]
  if (path === undefined) throw new Error('Could not determine the path of the Biome plugin file.')
  return path
}

/** Resolves `relativePath` against the directory of the bundled plugin file. */
export const resolveFromPlugin = (relativePath: string) => {
  const pluginPath = getPluginPath()
  const separator = pluginPath.includes('\\') ? '\\' : '/'
  const segments = pluginPath.split(separator).slice(0, -1)
  for (const segment of relativePath.split(/[\\/]/)) {
    if (segment === '..') segments.pop()
    else if (segment !== '.' && segment !== '') segments.push(segment)
  }
  return segments.join(separator)
}
