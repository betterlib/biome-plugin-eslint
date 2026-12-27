import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'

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

/** Runs only the plugins of the Biome config on the `src` directory. */
export const lintArguments = [
  'lint',
  '--only=plugin',
  '--reporter=json',
  '--max-diagnostics=none',
  'src',
]

export const parseDiagnostics = (output: string) => {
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

const runBiome = (root: string, args: string[]) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      process.execPath,
      [biomePath, ...args],
      { cwd: root, maxBuffer: 1024 ** 3 },
      (error, stdout, stderr) => (stdout ? resolve(stdout) : reject(error ?? new Error(stderr))),
    )
  })

export const lintWithBiome = async (root: string) =>
  parseDiagnostics(await runBiome(root, lintArguments))

/** Applies the safe fixes to the files in `src`. */
export const fixWithBiome = (root: string) => runBiome(root, [...lintArguments, '--write'])
