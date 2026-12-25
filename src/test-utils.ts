import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { bundlePlugin } from './bundle'
import { getRuntimePath } from './runtime-path'

type BiomeDiagnostic = {
  severity: string
  message: string
  location: {
    path: string
    start: { line: number; column: number }
    end: { line: number; column: number }
  }
}

const biomePath = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome')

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
) => {
  await writeFiles(root, {
    'biome.json': JSON.stringify({ root: true, plugins: ['./plugin.js'] }),
    'package.json': JSON.stringify({ type: 'module' }),
    ...Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [`src/${path}`, contents]),
    ),
  })
  await bundlePlugin({
    contents: `import { createEslintRule } from ${JSON.stringify(getRuntimePath('runtime'))}\n${contents}`,
    coreRules: ['no-var'],
    outfile: join(root, 'plugin.js'),
    resolveDir: root,
  })
  return root
}

/** Runs only the plugins of the Biome config in `root` on its `src` directory. */
export const lintWithBiome = async (root: string) => {
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      process.execPath,
      [biomePath, 'lint', '--only=plugin', '--reporter=json', '--max-diagnostics=none', 'src'],
      { cwd: root, maxBuffer: 1024 ** 3 },
      (error, stdout, stderr) => (stdout ? resolve(stdout) : reject(error ?? new Error(stderr))),
    )
  })
  const { diagnostics }: { diagnostics: BiomeDiagnostic[] } = JSON.parse(output)
  return diagnostics
    .toSorted(
      ({ location: a }, { location: b }) =>
        a.path.localeCompare(b.path) ||
        a.start.line - b.start.line ||
        a.start.column - b.start.column,
    )
    .map(({ severity, message, location: { path, start, end } }) => ({
      path: path.replaceAll('\\', '/').replace(/^src\//, ''),
      severity,
      message,
      start: `${start.line}:${start.column}`,
      end: `${end.line}:${end.column}`,
    }))
}
