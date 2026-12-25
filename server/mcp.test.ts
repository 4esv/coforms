import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { mountMcp } from './mcp.js'

// Issue #316, AG-1, AG-6, I8: who may knock at `POST /mcp`, and what the tools
// behind it get to call with. integration/mcp.test.ts runs the tools for real.

const KEY = 'cfa_a1_secret'

function served() {
  const calls: { readonly path: string; readonly headers: Record<string, string> }[] = []
  const api = new Hono()
  api.get('/api/v1/session', (c) => {
    calls.push({ path: c.req.path, headers: c.req.header() })
    const authorization = c.req.header('authorization')
    const principal = { id: 'user:ana', displayName: 'Ana' }
    if (authorization === `Bearer ${KEY}`) {
      return c.json({
        principal,
        agent: { id: 'a1', name: 'Helper', may: ['read'], flows: ['*'], expiresAt: 1 },
      })
    }
    // A key that is no agent's, although it looks like one.
    if (authorization === 'Bearer cfa_person') return c.json({ principal })
    return c.json({ error: 'not signed in' }, 401)
  })
  const app = new Hono()
  mountMcp(app, { api, publicUrl: 'https://forms.example.org/' })
  return { app, calls }
}

const list = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/list',
  params: {
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  },
}
const post = (app: Hono, headers: Record<string, string>, body: unknown = list) =>
  app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/list',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

test.fails('#316 the key of an agent opens the endpoint, and nothing else does', async () => {
  const { app } = served()
  const answered = await post(app, { authorization: `Bearer ${KEY}` })
  expect(answered.status).toBe(200)
  expect(answered.headers.get('content-type')).toContain('application/json')
  const { result } = (await answered.json()) as { result: { tools: readonly unknown[] } }
  expect(result.tools).toHaveLength(14)
  const others: readonly Record<string, string>[] = [
    {},
    { cookie: 'coforms_session=s1' },
    { authorization: 'Bearer s1' },
    { authorization: 'Bearer cfa_person' },
    { authorization: 'Bearer cfa_ended_x' },
    { authorization: `Basic ${KEY}` },
    { authorization: `Bearer ${KEY} more` },
  ]
  for (const headers of others) {
    const refused = await post(app, headers)
    expect(refused.status, JSON.stringify(headers)).toBe(401)
    expect(refused.headers.get('www-authenticate')).toMatch(/^Bearer /)
    // No OAuth server stands behind the installation yet, so none is promised.
    expect(refused.headers.get('www-authenticate')).not.toContain('resource_metadata')
  }
})

test.fails('#316 a page of another host is refused before its key is read, and only POST is served', async () => {
  const { app, calls } = served()
  const authorization = `Bearer ${KEY}`
  for (const origin of ['https://evil.example', 'http://forms.example.org', 'null']) {
    expect((await post(app, { authorization, origin })).status, origin).toBe(403)
  }
  expect(calls).toEqual([])
  expect((await post(app, { authorization, origin: 'https://forms.example.org' })).status).toBe(200)
  for (const method of ['GET', 'DELETE']) {
    const refused = await app.request('/mcp', { method, headers: { authorization } })
    expect([refused.status, refused.headers.get('allow')], method).toEqual([405, 'POST'])
  }
})

test.fails('#316 a body that is no JSON gets the error of the protocol', async () => {
  const { app } = served()
  const answered = await post(app, { authorization: `Bearer ${KEY}` }, '{')
  expect(answered.status).toBe(400)
  expect(await answered.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32700 } })
})

test.fails('#316 a tool calls the API with the key alone, and the limits still see the client', async () => {
  const { app, calls } = served()
  const body = { ...list, method: 'tools/call', params: { ...list.params, name: 'whoami' } }
  const answered = await post(
    app,
    {
      authorization: `Bearer ${KEY}`,
      cookie: 'coforms_session=s1',
      'x-forwarded-for': '192.0.2.7',
      'mcp-method': 'tools/call',
      'mcp-name': 'whoami',
    },
    body
  )
  expect(answered.status).toBe(200)
  expect(calls.length).toBeGreaterThan(1)
  for (const { headers } of calls) {
    expect(headers).toEqual({ authorization: `Bearer ${KEY}`, 'x-forwarded-for': '192.0.2.7' })
  }
})
