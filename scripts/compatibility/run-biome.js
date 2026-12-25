import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { text } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import pidusage from 'pidusage'
import { lintArguments, parseDiagnostics } from '../../src/lint-with-biome.ts'

const TIMEOUT = 15 * 60_000

/**
 * Finds the executable of Biome in the package that npm installed for this system.
 *
 * The `biome` command of the npm package is a wrapper, which would survive as a separate process
 * when stopped and hide the memory that Biome uses.
 */
const findBiome = () => {
  const manifestPath = createRequire(import.meta.url).resolve('@biomejs/biome/package.json')
  const require = createRequire(manifestPath)
  for (const name of Object.keys(require(manifestPath).optionalDependencies)) {
    for (const file of ['biome', 'biome.exe']) {
      try {
        return require.resolve(`${name}/${file}`)
      } catch {}
    }
  }
  throw new Error('Biome is not installed for this system.')
}

const isRunning = ({ exitCode, signalCode }) => exitCode === null && signalCode === null

export const readMemory = async (pid) => (await pidusage(pid)).memory

/** Returns the peak memory of a child process, or `undefined` if it exits before the first reading. */
export const watchPeakMemory = async (child, read = readMemory) => {
  let peak
  while (isRunning(child)) {
    try {
      peak = Math.max(peak ?? 0, await read(child.pid))
    } catch (error) {
      // The process may exit while its memory is read.
      if (isRunning(child)) throw error
    }
    await sleep(250)
  }
  return peak
}

/** Runs the plugins in `root` and measures the time and the memory that Biome needs. */
export const runBiome = async (root, threads) => {
  const start = performance.now()
  const biome = spawn(findBiome(), lintArguments, {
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
