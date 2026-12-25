import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Issue #213, DE-1, DE-3, ADR 0011: run the real `coforms` entry point as a
// child process and wait for its readiness endpoint. The tests drive the same
// binary that an installation runs, not a harness seam.

const REPO = join(import.meta.dirname, '..')
const READY_INTERVAL_MS = 250
const READY_TIMEOUT_MS = 60_000
const STOP_TIMEOUT_MS = 10_000

/** A child process that serves, its captured stderr, and the way to stop it. */
export type CoformsProcess = {
  readonly child: ChildProcess
  readonly stderr: () => string
  readonly stop: () => Promise<void>
}

/** Run `node --experimental-strip-types cli/main.ts <args>` and wait for /readyz. */
export async function startCoforms(
  args: readonly string[],
  publicUrl: string,
  timeoutMs: number = READY_TIMEOUT_MS
): Promise<CoformsProcess> {
  const cli = join(REPO, 'cli', 'main.ts')
  const child = spawn(process.execPath, ['--experimental-strip-types', cli, ...args], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderr = ''
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  // Drain stdout so a chatty command cannot block on a full pipe.
  child.stdout?.on('data', () => {})
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk
  })

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    await Promise.race([
      once(child, 'exit'),
      delay(STOP_TIMEOUT_MS).then(() => {
        child.kill('SIGKILL')
      }),
    ])
  }

  const service: CoformsProcess = { child, stderr: () => stderr, stop }
  try {
    await waitForReady(child, `${publicUrl}/readyz`, timeoutMs, () => stderr)
  } catch (error) {
    await stop()
    throw error
  }
  return service
}

async function waitForReady(
  child: ChildProcess,
  readyUrl: string,
  timeoutMs: number,
  stderr: () => string
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastFailure = 'no request was made'
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const how =
        child.signalCode !== null ? `signal ${child.signalCode}` : `code ${child.exitCode}`
      throw new Error(`coforms exited with ${how} before ${readyUrl} answered:\n${stderr()}`)
    }
    try {
      const response = await fetch(readyUrl)
      if (response.ok) return
      lastFailure = `HTTP ${response.status}: ${await response.text()}`
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error)
    }
    await delay(READY_INTERVAL_MS)
  }
  throw new Error(`${readyUrl} did not answer within ${timeoutMs} ms (${lastFailure})\n${stderr()}`)
}

/**
 * Run one command of the CLI and wait for it beside the test. A command that
 * blocks the test for longer than the server keeps a connection leaves the
 * next `fetch` a connection that the server has closed.
 */
export async function commandLine(
  args: readonly string[],
  env: NodeJS.ProcessEnv
): Promise<{ readonly status: number | null; readonly out: string; readonly text: string }> {
  const cli = join(REPO, 'cli', 'main.ts')
  const child = spawn(process.execPath, ['--experimental-strip-types', cli, ...args], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  let error = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    error += chunk
  })
  const [status] = (await once(child, 'close')) as [number | null]
  return { status, out, text: out + error }
}
