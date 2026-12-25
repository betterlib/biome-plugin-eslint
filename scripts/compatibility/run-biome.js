import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { text } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import { lintArguments, parseDiagnostics } from '../../src/lint-with-biome.ts'

const TIMEOUT = 15 * 60_000

const binary = process.platform === 'win32' ? 'biome.exe' : 'biome'
// The `biome` command of the npm package is a wrapper, which would survive as a separate process
// when stopped and hide the memory that Biome uses.
const biomePath = createRequire(
  createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome'),
).resolve(`@biomejs/cli-${process.platform}-${process.arch}/${binary}`)

const watchPeakMemory = async (biome) => {
  if (process.platform === 'win32') {
    const script = `$p = Get-Process -Id ${biome.pid}; while ($p -and -not $p.HasExited) { $p.PeakPagedMemorySize64; Start-Sleep -Milliseconds 250; $p.Refresh() }`
    const watcher = spawn('powershell.exe', ['-NoProfile', '-Command', script])
    return Math.max(0, ...(await text(watcher.stdout)).split(/\s+/).map(Number))
  }
  let peak = 0
  while (biome.exitCode === null && biome.signalCode === null) {
    const resident = await text(spawn('ps', ['-o', 'rss=', '-p', String(biome.pid)]).stdout)
    peak = Math.max(peak, Number(resident) * 1024)
    await sleep(250)
  }
  return peak
}

/** Runs the plugins in `root` and measures the time and the memory that Biome needs. */
export const runBiome = async (root, threads) => {
  const start = performance.now()
  const biome = spawn(biomePath, lintArguments, {
    cwd: root,
    env: { ...process.env, RAYON_NUM_THREADS: String(threads) },
    timeout: TIMEOUT,
  })
  const exit = new Promise((resolve, reject) => {
    biome.on('error', reject)
    biome.on('close', (code) => resolve({ code, time: performance.now() - start }))
  })
  const [stdout, stderr, { code, time }, memory] = await Promise.all([
    text(biome.stdout),
    text(biome.stderr),
    exit,
    watchPeakMemory(biome),
  ])
  if (biome.killed) throw new Error(`Biome did not finish within ${TIMEOUT / 60_000} minutes`)
  if (!stdout) throw new Error(`Biome exited with code ${code}. ${stderr}`.trim())
  return { diagnostics: parseDiagnostics(stdout), memory, time }
}
