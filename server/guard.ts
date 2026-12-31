// Issue #291, #224, I8: what every request passes before a route reads it. A
// body has a limit, so one request cannot fill the memory. An answer is not
// framed and not guessed to be a page. The interface runs the scripts of this
// server only and talks to this server only, so a mistake in a page cannot
// load code or send a form's answers elsewhere.

import { createHash } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import type { Pool } from 'pg'

/** The largest body that a request may carry: a definition or the values of one form. */
export const MAX_BODY_BYTES = 1024 * 1024

/**
 * How many objects and lists may stand inside each other in a body. The deepest
 * definition has a few dozen. A deeper value is stored in a moment, and then every
 * read that writes it out again runs out of stack (I8).
 */
export const MAX_BODY_DEPTH = 100

/** The JSON of a body. It throws for a body that is no JSON, and answers 400 to one that is too deep. */
export async function readJson(c: Context): Promise<unknown> {
  const body: unknown = await c.req.json()
  if (isDeeper(body, MAX_BODY_DEPTH)) {
    const error = `the body has more than ${MAX_BODY_DEPTH} objects or lists inside each other`
    throw new HTTPException(400, { res: c.json({ error }, 400) })
  }
  return body
}

/** Level by level and not by calling itself, because the value may be deeper than the stack. */
function isDeeper(value: unknown, most: number): boolean {
  let level = holders([value])
  for (let depth = 0; depth < most && level.length > 0; depth += 1) {
    level = level.flatMap((one) => holders(Object.values(one)))
  }
  return level.length > 0
}

const holders = (values: readonly unknown[]): readonly object[] =>
  values.filter((one) => typeof one === 'object' && one !== null)

/**
 * Whether the page that a request names as its origin is a page of this
 * server. A browser names the origin of every post and WebSocket; a client
 * that is not a browser names none.
 */
export function ownOrigin(headers: Headers, publicUrl: string): boolean {
  const origin = headers.get('origin')
  if (origin === null) return true
  if (!URL.canParse(origin)) return false
  return origin === new URL(publicUrl).origin || new URL(origin).host === headers.get('host')
}

/**
 * Read a refused body to its end and keep nothing of it. A browser that is
 * still sending when the server hangs up shows a network error, not the answer.
 */
async function readOut(c: Context, most: number): Promise<void> {
  try {
    const reader = c.req.raw.body?.getReader()
    for (let read = 0; reader !== undefined && read < most; ) {
      const { done, value } = await reader.read()
      if (done) return
      read += value.length
    }
    await reader?.cancel()
  } catch {
    // The connection is gone, or the limit read the body already.
  }
}

/** The one route whose body is a file (ADR 0031). */
const UPLOAD = /^\/api\/v1\/instances\/[^/]+\/files\/[^/]+$/

/** Mount the limits in front of every route. */
export function mountGuard(app: Hono, maxFileBytes: number = MAX_BODY_BYTES): void {
  app.use('*', async (c, next) => {
    c.header('x-content-type-options', 'nosniff')
    c.header('x-frame-options', 'DENY')
    c.header('referrer-policy', 'same-origin')
    await next()
  })
  const values = bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: `the body is larger than ${MAX_BODY_BYTES / 1024} KiB` }, 413),
  })
  const file = bodyLimit({
    maxSize: maxFileBytes,
    onError: async (c) => {
      await readOut(c, maxFileBytes * 4)
      return c.json({ error: `a file has at most ${maxFileBytes / 1024 / 1024} MB` }, 413)
    },
  })
  app.use('*', (c, next) =>
    c.req.method === 'POST' && UPLOAD.test(c.req.path) ? file(c, next) : values(c, next)
  )
}

/** How large the log and the files of a demo may grow. The server holds the log in memory, and strangers write both. */
export const DEMO_LOG_BYTES = 64 * 1024 * 1024
const DEMO_SIZE_KEPT_MS = 10_000

/** Refuse the writes of a demo whose log is full, so that visitors cannot fill the disk of its host (ID-7). */
export function mountDemoLimit(app: Hono, pool: Pool): void {
  let size = 0
  let until = 0
  app.use('/api/v1/*', async (c, next) => {
    if (c.req.method === 'GET' || c.req.path.startsWith('/api/v1/auth/')) return next()
    if (Date.now() >= until) {
      until = Date.now() + DEMO_SIZE_KEPT_MS
      const read = await pool.query<{ size: string }>(
        "select pg_total_relation_size('events') + pg_total_relation_size('file_contents') as size"
      )
      size = Number(read.rows[0]?.size ?? 0)
    }
    if (size < DEMO_LOG_BYTES) return next()
    return c.json({ error: 'this demo is full; its owner can start it again from nothing' }, 507)
  })
}

/** The policy of the interface page: its inline module by its hash, and nothing from another host. */
export function pagePolicy(c: Context, html: string): string {
  const inline = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map(
    ([, source]) => `'sha256-${createHash('sha256').update(source).digest('base64')}'`
  )
  // Some browsers do not count the WebSocket of the same host as 'self'.
  const host = c.req.header('host') ?? ''
  const sockets = /^[\w.:[\]-]+$/.test(host) ? ` ws://${host} wss://${host}` : ''
  return [
    "default-src 'self'",
    `script-src ${["'self'", ...inline].join(' ')}`,
    `connect-src 'self'${sockets}`,
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}
