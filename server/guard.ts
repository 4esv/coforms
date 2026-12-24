// Issue #291, #224, I8: what every request passes before a route reads it. A
// body has a limit, so one request cannot fill the memory. An answer is not
// framed and not guessed to be a page. The interface runs the scripts of this
// server only and talks to this server only, so a mistake in a page cannot
// load code or send a form's answers elsewhere.

import { createHash } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

/** The largest body that a request may carry: a definition or the values of one form. */
export const MAX_BODY_BYTES = 1024 * 1024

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

/** Mount the limits in front of every route. */
export function mountGuard(app: Hono): void {
  app.use('*', async (c, next) => {
    c.header('x-content-type-options', 'nosniff')
    c.header('x-frame-options', 'DENY')
    c.header('referrer-policy', 'same-origin')
    await next()
  })
  app.use(
    '*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) =>
        c.json({ error: `the body is larger than ${MAX_BODY_BYTES / 1024} KiB` }, 413),
    })
  )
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
