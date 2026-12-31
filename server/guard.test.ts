import { Hono } from 'hono'
import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { type Config, defaultConfig } from './config.js'
import { createDirectoryUser } from './demoDirectory.js'
import { useDirectoryPool } from './directory.js'
import { DEMO_LOG_BYTES, MAX_BODY_BYTES, MAX_BODY_DEPTH, readJson } from './guard.js'
import { createApp } from './http.js'

// Issue #291, #224, ID-2, I8: what the server refuses before a route reads it.
// A demo on a public address has strangers in front of it, so a return path
// never leaves the server, a body has a limit and a page names what it may load.

const pool = { query: () => Promise.resolve({ rows: [] }) } as unknown as Pool
const demo: Config = {
  ...defaultConfig,
  identity: { provider: 'demo', demoKey: 'sesame' },
}

/** Where the demo sign-in sends a visitor who brings the key and this return path. */
async function returned(returnTo: string): Promise<string> {
  const app = createApp(demo, pool)
  const query = `key=sesame&returnTo=${encodeURIComponent(returnTo)}`
  const response = await app.request(`/api/v1/auth/login?${query}`)
  const location = response.headers.get('location') ?? ''
  return new URL(location, 'http://here.test').searchParams.get('returnTo') ?? ''
}

test.each([
  '//evil.test',
  '/\t/evil.test',
  '/\n/evil.test',
  '/\\evil.test',
  '/.//evil.test',
  '/a/..//evil.test',
  'https://evil.test/',
  'javascript:alert(1)',
])('ID-2 a return path cannot leave the server: %j', async (path) => {
  const target = new URL(await returned(path), 'http://here.test')
  expect(target.host).toBe('here.test')
  expect(await returned(path)).toBe('/')
})

test('ID-2 a return path keeps its query and its fragment', async () => {
  expect(await returned('/?flow=trip&instance=a%20b#diff')).toBe('/?flow=trip&instance=a%20b#diff')
})

test('#291 a body over the limit is refused before a session is read', async () => {
  const app = createApp(demo, pool)
  const big = 'x'.repeat(MAX_BODY_BYTES + 1)
  for (const path of ['/api/v1/auth/demo', '/api/v1/operations', '/api/v1/flows']) {
    const sent = await app.request(path, { method: 'POST', body: big })
    expect(sent.status, path).toBe(413)
    // A body that does not say its length is counted as it arrives.
    const stream = new Blob([big]).stream()
    const chunked = new Request(`http://here.test${path}`, {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit)
    expect((await app.request(chunked)).status, path).toBe(413)
  }
})

test('#316 I8 a body with too many levels is refused, because nobody could read it again', async () => {
  const nested = (levels: number) => '['.repeat(levels) + ']'.repeat(levels)
  const sent = async (levels: number) => {
    const body = `{"id":"one","type":"instance.started@1","at":1,"payload":${nested(levels)}}`
    const posted = new Request('http://here.test/', { method: 'POST', body })
    const reader = new Hono()
    reader.post('/', async (c) => c.json({ read: typeof (await readJson(c)) }))
    return reader.request(posted)
  }
  expect((await sent(MAX_BODY_DEPTH - 1)).status).toBe(200)
  for (const levels of [MAX_BODY_DEPTH, 8_000, 400_000]) {
    const answer = await sent(levels)
    expect(answer.status, String(levels)).toBe(400)
    expect(await answer.json()).toEqual({
      error: 'the body has more than 100 objects or lists inside each other',
    })
  }
})

test('I8 every answer refuses a frame and a guessed type', async () => {
  const app = createApp(demo, pool)
  for (const path of ['/', '/healthz', '/api/v1/session']) {
    const { headers } = await app.request(path)
    expect(headers.get('x-content-type-options'), path).toBe('nosniff')
    expect(headers.get('x-frame-options'), path).toBe('DENY')
    expect(headers.get('referrer-policy'), path).toBe('same-origin')
  }
})

test('I8 the page runs its own scripts only and talks to its own server only', async () => {
  const app = createApp(demo, pool)
  // The classic page has the one inline module; the built page has none (server/static.test.ts).
  const response = await app.request('/classic/', { headers: { host: 'forms.test' } })
  const policy = response.headers.get('content-security-policy') ?? ''
  const rule = (name: string): string =>
    policy.split('; ').find((part) => part.startsWith(`${name} `)) ?? ''
  expect(rule('script-src')).toMatch(/^script-src 'self' 'sha256-[A-Za-z0-9+/]{43}='$/)
  expect(rule('connect-src')).toBe("connect-src 'self' ws://forms.test wss://forms.test")
  expect(rule('frame-ancestors')).toBe("frame-ancestors 'none'")
  expect(rule('base-uri')).toBe("base-uri 'none'")
  // The page takes no server from its address: a link would send the answers of a form elsewhere.
  expect(await response.text()).not.toContain("get('baseUrl')")
})

test('ID-7 a demo whose log is full refuses writes, and still opens and reads', async () => {
  const full = {
    query: (text: string) =>
      Promise.resolve({
        rows: text.includes('pg_total_relation_size') ? [{ size: String(DEMO_LOG_BYTES) }] : [],
      }),
  } as unknown as Pool
  const status = async (config: Config, method: string, path: string): Promise<number> =>
    (await createApp(config, full).request(path, { method })).status
  expect(await status(demo, 'POST', '/api/v1/operations')).toBe(507)
  expect(await status(demo, 'PUT', '/api/v1/flows/trip/draft')).toBe(507)
  expect(await status(demo, 'GET', '/api/v1/session')).toBe(401)
  expect(await status(demo, 'POST', '/api/v1/auth/demo')).not.toBe(507)
  // A real installation has no such limit.
  expect(await status(defaultConfig, 'POST', '/api/v1/operations')).toBe(401)
})

test('ID-7 a person of a demo has an address that reaches nobody', async () => {
  const inserted = { query: () => Promise.resolve({ rows: [], rowCount: 1 }) } as unknown as Pool
  const config = { ...demo, databaseUrl: 'postgres://guard.test/x' }
  useDirectoryPool(config, inserted)
  const create = (email: string) => createDirectoryUser(config, { email, displayName: 'Ana' })
  for (const email of ['ana@example.org', 'ana@mail.example.com', 'ana@demo.local', 'a@b.test']) {
    expect((await create(email)).id).not.toBe('')
  }
  const wrong = [
    'ana@gmail.com',
    'ana@notexample.org',
    'a@example.org@gmail.com',
    'ana@gmail.com, b@example.org',
    'ana@gmail.com\nb@example.org',
    'ana',
  ]
  for (const email of wrong) {
    await expect(create(email), email).rejects.toThrow('example domain')
  }
})
