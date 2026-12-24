import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { type Config, defaultConfig } from './config.js'
import { MAX_BODY_BYTES } from './guard.js'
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
  const response = await app.request('/', { headers: { host: 'forms.test' } })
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
