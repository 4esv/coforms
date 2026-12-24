import { existsSync } from 'node:fs'
import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { defaultConfig } from './config.js'
import { createApp } from './http.js'

// Issue #224, ADR 0025, DX-4: the release server serves the built interface at
// the site root and at every address of a screen, and the classic one under
// `/classic/` with its modules transpiled. The API and the operational routes
// keep their own paths.

/** A pool that answers no query: these routes never read the store. */
const pool = { query: () => Promise.resolve({ rows: [] }) } as unknown as Pool

test('#224 the server serves the app and the generated client, and not the API', async () => {
  const app = createApp(defaultConfig, pool)

  const index = await app.request('/classic/')
  expect(index.status).toBe(200)
  expect(index.headers.get('content-type')).toContain('text/html')

  const appModule = await app.request('/app/app.js')
  expect(appModule.status).toBe(200)
  expect(appModule.headers.get('content-type')).toContain('text/javascript')
  expect(await appModule.text(), 'the type annotations are stripped').not.toContain(
    'export interface'
  )

  const client = await app.request('/client/client.js')
  expect(client.status).toBe(200)
  expect(await client.text()).toContain('export function setClient')

  const health = await app.request('/healthz')
  expect(health.status, 'the interface never shadows the readiness surface').toBe(200)

  const session = await app.request('/api/v1/session')
  expect(session.status, 'the interface never shadows the API').toBe(401)

  const missing = await app.request('/app/missing.js')
  expect(missing.status).toBe(404)
})

test('ADR 0025 every address of a screen answers the page, and says so when nobody built it', async () => {
  const app = createApp(defaultConfig, pool)
  const built = existsSync(new URL('../interface/dist/index.html', import.meta.url))
  for (const path of [
    '/',
    '/requests',
    '/requests/REQ-1042',
    '/?flow=travel&instance=1',
    '/app/',
  ]) {
    const page = await app.request(path)
    expect(page.status, path).toBe(built ? 200 : 503)
    if (!built) expect(await page.text()).toContain('pnpm build:web')
    else {
      const policy = page.headers.get('content-security-policy') ?? ''
      expect(policy).toContain("script-src 'self';")
      expect(policy).toContain("default-src 'self'")
      expect(await page.text(), 'the page holds no inline script').not.toMatch(
        /<script(?![^>]*src=)/
      )
    }
  }
  // An unknown route of the API and a missing file are no page.
  expect((await app.request('/api/v1/nothing')).status).toBe(404)
  expect((await app.request('/assets/missing-12345678.js')).status).toBe(built ? 404 : 503)
  expect((await app.request('/assets/..%2findex.html')).status).toBe(built ? 404 : 503)
  expect((await app.request('/favicon.ico')).status).toBe(404)
})
