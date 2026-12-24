// A connection that drops while a decision is on its way (RT-4). Nobody knows
// then whether the server heard it, so the same operation goes out again when
// the connection is back: its id makes the second one the first (I1, I2).

import { problemOf } from './errors.js'

export interface Line {
  readonly online: () => boolean
  /** Resolves when the connection returns, or after this long. */
  readonly wait: (ms: number) => Promise<void>
  readonly now: () => number
}

/** How long a person waits for an act before the page says that it failed. */
const PATIENCE_MS = 60_000
const PAUSES_MS = [500, 1_000, 2_000, 4_000] as const

const browser: Line = {
  online: () => navigator.onLine,
  wait: (ms) =>
    new Promise((done) => {
      const go = (): void => {
        clearTimeout(timer)
        window.removeEventListener('online', go)
        done()
      }
      const timer = setTimeout(go, ms)
      window.addEventListener('online', go)
    }),
  now: () => performance.now(),
}

/**
 * Send until the server answers; an answer that refuses is an answer. Only the
 * time with a connection counts: a device without one waits for it, because "the
 * server cannot be reached" would be wrong again the moment that it is back.
 */
export async function deliver<T>(send: () => Promise<T>, line: Line = browser): Promise<T> {
  let until = line.now() + PATIENCE_MS
  for (let turn = 0; ; turn += 1) {
    try {
      return await send()
    } catch (error: unknown) {
      const left = until - line.now()
      if (problemOf(error).kind !== 'offline') throw error
      if (!line.online()) {
        await line.wait(PATIENCE_MS)
        until = line.now() + PATIENCE_MS
        continue
      }
      if (left <= 0) throw error
      const pause = PAUSES_MS[Math.min(turn, PAUSES_MS.length - 1)] ?? 0
      await line.wait(Math.min(left, pause))
    }
  }
}
