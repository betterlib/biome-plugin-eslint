import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { bundlePlugin } from './bundle'
import { getRuntimePath } from './runtime-path'

export const writeFiles = async (directory: string, files: Record<string, string>) => {
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), contents)
  }
}

/** Creates a project in `root` with `files` in `src` and a plugin bundled from `contents`. */
export const createPluginProject = async (
  root: string,
  contents: string,
  files: Record<string, string>,
  { biomeConfig = {}, coreRules = ['no-undef', 'no-var'] } = {},
) => {
  await writeFiles(root, {
    'biome.json': JSON.stringify({ root: true, plugins: ['./plugin.js'], ...biomeConfig }),
    'package.json': JSON.stringify({ type: 'module' }),
    ...Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [`src/${path}`, contents]),
    ),
  })
  await bundlePlugin({
    contents: `import { createEslintRule } from ${JSON.stringify(getRuntimePath('runtime'))}\nexport { eslintLimit } from ${JSON.stringify(getRuntimePath('runtime'))}\n${contents}`,
    coreRules,
    outfile: join(root, 'plugin.js'),
    resolveDir: root,
  })
  return root
}
