// The one error type of the interface. A read or an intent that failed becomes
// a Problem, which says what kind it is, what the server's reason was in words,
// and which fields it names. The screens decide only where to show it (A9).

import { reasonOf } from '../../app/format.js'
import { RequestRefused } from '../../client/client.js'

export type ProblemKind =
  | 'offline'
  | 'signed-out'
  | 'no-access'
  | 'not-found'
  | 'conflict'
  | 'refused'
  | 'server'

export class Problem extends Error {
  override readonly name = 'Problem'
  constructor(
    readonly kind: ProblemKind,
    message: string,
    /** The server's message for each field it names, by key. */
    readonly fields: Readonly<Record<string, string>> = {},
    readonly status?: number
  ) {
    super(message)
  }
}

const KINDS: Readonly<Record<number, ProblemKind>> = {
  401: 'signed-out',
  403: 'no-access',
  404: 'not-found',
  409: 'conflict',
}

/** Turn anything that was thrown into a Problem. */
export function problemOf(error: unknown): Problem {
  if (error instanceof Problem) return error
  if (error instanceof RequestRefused) {
    const fields: Record<string, string> = {}
    for (const entry of error.errors) {
      const key = entry.path.split(/[./[]/)[0] ?? entry.path
      fields[key] ??= sentence(entry.message)
    }
    const kind = KINDS[error.status] ?? (error.status >= 500 ? 'server' : 'refused')
    return new Problem(kind, sentence(reasonOf(error)), fields, error.status)
  }
  if (error instanceof TypeError || navigator.onLine === false) {
    return new Problem('offline', 'The server cannot be reached.')
  }
  const status =
    error instanceof Error ? /request failed: (\d+)/.exec(error.message)?.[1] : undefined
  if (status !== undefined) {
    return new Problem(
      KINDS[Number(status)] ?? 'server',
      'The server did not answer as expected.',
      {},
      Number(status)
    )
  }
  return new Problem('server', error instanceof Error ? error.message : String(error))
}

/** A reason as a sentence: a capital first and one full stop last. */
export function sentence(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return trimmed
  if (/^is required\.?$/i.test(trimmed)) return 'This field is required.'
  const words = trimmed[0]?.toUpperCase() + trimmed.slice(1)
  return /[.!?]$/.test(words) ? words : `${words}.`
}
