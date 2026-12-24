import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { type Config, defaultConfig, loadConfig } from './config.js'
import { createApp } from './http.js'
import { clientAddress, createLimiter } from './limits.js'
import { nextTime } from './worker.js'

// ID-7, ADR 0024: a demo on a public address limits the writes and the tries
// of its key, for each client and for all of them.

const pool = { query: () => Promise.resolve({ rows: [] }) } as unknown as Pool
const app = (limits: Partial<Config['limits']>) =>
  createApp(
    {
      ...defaultConfig,
      identity: { provider: 'demo', demoKey: 'sesame' },
      limits: { ...defaultConfig.limits, trustedProxies: ['private'], ...limits },
    },
    pool
  )
/** A request that a proxy at `peer` passes on for `client`. */
const from = (client: string, peer = '172.18.0.1') =>
  [{ 'x-forwarded-for': client }, { incoming: { socket: { remoteAddress: peer } } }] as const

test('ID-7 a client gets its count back over the minute, and takes nothing while it waits', () => {
  let now = 0
  const limiter = createLimiter(2, 3, () => now)
  expect([limiter.take('a'), limiter.take('a'), limiter.take('a')]).toEqual([0, 0, 30])
  // The refused one did not count against the others.
  expect(limiter.take('b')).toBe(0)
  expect(limiter.take('c')).toBe(20)
  now = 30_000
  expect(limiter.take('a')).toBe(0)
})

test('ID-7 without a limit nothing is counted', () => {
  const limiter = createLimiter(0, 0)
  for (let n = 0; n < 1000; n += 1) expect(limiter.take('a')).toBe(0)
})

test('ID-7 many addresses do not fill the memory and do not get around the limit', () => {
  const limiter = createLimiter(1, 0, () => 0)
  let passed = 0
  for (let n = 0; n < 12_000; n += 1) if (limiter.take(`client-${n}`) === 0) passed += 1
  expect(passed).toBeLessThanOrEqual(10_001)
})

test('ID-7 the forwarded address counts only behind a trusted proxy, and only its last part', () => {
  const inside = (address: string) => address.startsWith('172.')
  expect(clientAddress('203.0.113.9', '198.51.100.1', inside)).toBe('203.0.113.9')
  expect(clientAddress('172.18.0.1', '198.51.100.1', inside)).toBe('198.51.100.1')
  expect(clientAddress('::ffff:172.18.0.1', 'made-up, 198.51.100.1, 172.18.0.7', inside)).toBe(
    '198.51.100.1'
  )
  expect(clientAddress('172.18.0.1', undefined, inside)).toBe('172.18.0.1')
  // One /64 is one client.
  expect(clientAddress('172.18.0.1', '2001:db8:1:2::9', inside)).toBe(
    clientAddress('172.18.0.1', '[2001:db8:1:2:aaaa::1]:443', inside)
  )
})

test('ID-7 a write too many answers 429 with the time to wait; a read goes on', async () => {
  const server = app({ writes: 2 })
  const write = (client: string) => {
    const [headers, env] = from(client)
    return server.request('/api/v1/operations', { method: 'POST', headers, body: '{}' }, env)
  }
  expect((await write('198.51.100.1')).status).toBe(401)
  expect((await write('198.51.100.1')).status).toBe(401)
  const refused = await write('198.51.100.1')
  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
  expect(await refused.json()).toMatchObject({ code: 'rate-limited' })
  expect((await write('198.51.100.2')).status).toBe(401)
  const [headers, env] = from('198.51.100.1')
  expect((await server.request('/api/v1/session', { headers }, env)).status).toBe(401)
  expect((await server.request('/healthz', { headers }, env)).status).toBe(200)
})

test('ID-7 a guesser of the key is stopped on every way in, also with the right key', async () => {
  const server = app({ keyTries: 2 })
  const [headers, env] = from('198.51.100.1')
  const open = (key: string) => server.request(`/api/v1/auth/login?key=${key}`, { headers }, env)
  const post = (key: string) =>
    server.request(
      '/api/v1/auth/demo',
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key, principal: 'x' }),
      },
      env
    )
  expect((await open('sesame')).status).toBe(303)
  // A wrong key leads to the sign-in page, which says so.
  expect((await open('one')).headers.get('location')).toContain('problem=key')
  expect((await post('two')).status).toBe(403)
  expect((await post('three')).status).toBe(429)
  const alone = await server.request(
    '/api/v1/auth/demo/key',
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'sesame' }),
    },
    env
  )
  expect(alone.status).toBe(429)
  expect((await open('sesame')).status).toBe(429)
  const [others] = from('198.51.100.2')
  const other = await server.request('/api/v1/auth/login?key=sesame', { headers: others }, env)
  expect(other.status).toBe(303)
})

test('ID-7 a normal installation has no limit; the environment sets one', () => {
  expect(defaultConfig.limits).toMatchObject({ writes: 0, writesTotal: 0, keyTries: 0 })
  const env = {
    COFORMS_CONFIG: '/nowhere',
    COFORMS_LIMIT_WRITES: '60',
    COFORMS_TRUSTED_PROXIES: 'private,192.0.2.1',
    COFORMS_DEMO_RESET: 'daily 04:00 UTC',
  }
  const config = loadConfig(new Map(), env)
  expect(config.limits).toMatchObject({ writes: 60, trustedProxies: ['private', '192.0.2.1'] })
  expect(config.demo.reset).toBe('daily 04:00 UTC')
  expect(() => loadConfig(new Map(), { ...env, COFORMS_DEMO_RESET: 'at night' })).toThrow('daily')
})

test('ID-7 the daily reset runs at the next time the UTC clock shows', () => {
  const at = (text: string) => Date.parse(text)
  expect(nextTime(240, at('2026-12-24T03:59:59Z'))).toBe(at('2026-12-24T04:00:00Z'))
  expect(nextTime(240, at('2026-12-24T04:00:00Z'))).toBe(at('2026-12-25T04:00:00Z'))
})
