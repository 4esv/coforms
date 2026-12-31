// AG-6, AG-1, I8, ADR 0036: `POST /mcp`, the Model Context Protocol over HTTP.
//
// The route holds no rule of its own. Each tool calls this same application in
// the process, with the key that came with the request, so it passes the same
// authentication, the same limits and the same refusals as a call over the
// network. It keeps no session: whatever arrives stands on its own.

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { Answer, Call } from '../mcp/api.js'
import { kitOf } from '../mcp/kit.js'
import { answer, NOT_JSON } from '../mcp/protocol.js'
import { readJson } from './guard.js'
import { newOperationId } from './ids.js'
import { VERSION } from './version.js'

const KEY = /^bearer (cfa_[\w-]+)$/i

export function mountMcp(
  app: Hono,
  options: {
    /** The application that answers the public API; the tools call nothing else. */
    readonly api: Hono
    readonly publicUrl: string
    /**
     * Whether a key works now. Only the key of an agent opens the endpoint
     * (AG-1). A person's own session would let an assistant decide as them,
     * which AG-3 is there to prevent, so a cookie or another token is refused.
     * A later way to sign in an agent (OAuth) belongs here.
     */
    readonly keyWorks: (key: string) => Promise<boolean>
  }
): void {
  const { api, keyWorks } = options
  const origin = new URL(options.publicUrl).origin
  const base = options.publicUrl.replace(/\/+$/, '')
  app.post('/mcp', async (c) => {
    // A page of another host that found its way to this address has no business
    // here. Unlike the interface, this does not take the Host header for proof.
    const from = c.req.header('origin')
    if (from !== undefined && from !== origin) {
      return c.json({ error: 'a page of another origin may not use this address' }, 403)
    }
    const forwarded = c.req.header('x-forwarded-for')
    const key = KEY.exec(c.req.header('authorization') ?? '')?.[1]
    if (key === undefined || !(await keyWorks(key))) return noKey(c)
    const call: Call = async (method, path, body) => {
      const response = await api.fetch(
        new Request(`${origin}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${key}`,
            // The limits count the client and not this process (ADR 0024).
            ...(forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        c.env
      )
      return { status: response.status, body: await jsonOf(response) }
    }
    let message: unknown
    try {
      message = await readJson(c)
    } catch (error) {
      if (error instanceof HTTPException) throw error
      return c.json(NOT_JSON.body ?? {}, 400)
    }
    const kit = kitOf(
      { call, clock: () => Date.now(), ids: newOperationId, origin: base },
      VERSION,
      flowSchema()
    )
    const { status, body, fault } = await answer(message, kit, (name) => c.req.header(name))
    if (fault !== undefined) console.error(fault)
    return body === undefined ? c.body(null, 202) : c.json(body, status as 200)
  })
  // There is no stream to open and no session to end.
  app.all('/mcp', (c) => {
    c.header('allow', 'POST')
    return c.json({ error: 'this address takes POST only' }, 405)
  })
}

function noKey(c: Context): Response {
  c.header(
    'www-authenticate',
    'Bearer realm="CoForms", error="invalid_token", error_description="Send the key of an agent as a bearer token"'
  )
  return c.json(
    {
      error:
        'this address takes the key of an agent that works now, as "Authorization: Bearer cfa_..."; a person makes one under Preferences, Agents',
    },
    401
  )
}

/** The JSON of an answer. One that is no JSON, such as a fault, has nothing for a tool. */
export async function jsonOf(response: Response): Promise<Answer['body']> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

let schema: string | undefined

/** The JSON Schema of a definition. A checkout and the image hold it at different depths. */
export function flowSchema(): string {
  if (schema !== undefined) return schema
  for (const candidate of ['../schemas/flow/v2.json', '../../schemas/flow/v2.json']) {
    const path = fileURLToPath(new URL(candidate, import.meta.url))
    if (existsSync(path)) {
      schema = readFileSync(path, 'utf8')
      return schema
    }
  }
  throw new Error('schemas/flow/v2.json is missing')
}
