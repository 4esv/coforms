import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { parse } from 'yaml'
import { AGENT_INTENTS, AGENT_ROUTES } from '../engine/agents.js'
import { defaultConfig, loadConfig } from '../server/config.js'
import { createApp } from '../server/http.js'
import { INTENT_TYPES } from '../server/intents.js'

// Issue #315, S19, AG-1, AG-3, I8: what an agent may do is a table, and the
// table names every route and every intent. A route that somebody adds is
// refused to a key, and this test fails until they say what it needs.

/** Every route of the API as the server has it, with everything on that adds one. */
function routes(): readonly string[] {
  const app = createApp(
    { ...defaultConfig, identity: { ...defaultConfig.identity, provider: 'demo' } } as never,
    {} as Pool
  )
  return [
    ...new Set(
      app.routes
        .filter(({ method, path }) => method !== 'ALL' && path.startsWith('/api/v1/'))
        .map(({ method, path }) => `${method} ${path}`)
    ),
  ]
}

test('#315 AG-1 AG-3 every route of the API says what a key needs for it', () => {
  expect([...routes()].sort()).toEqual(Object.keys(AGENT_ROUTES).sort())
})

test('#315 AG-1 AG-3 every intent says what a key needs for it', () => {
  expect(Object.keys(AGENT_INTENTS).sort()).toEqual([...INTENT_TYPES].sort())
})

test('#315 AG-1 I8 a route that names a form or a request keeps the key to its forms', () => {
  for (const [route, { needs, within }] of Object.entries(AGENT_ROUTES)) {
    if (needs === 'person') continue
    if (route.includes('/flows/:slug')) expect(within, route).toBe('flow')
    if (route.includes('/instances/:instanceId')) expect(within, route).toBe('instance')
    expect(route.includes('/admin/'), route).toBe(false)
  }
})

test('#315 AG-3 the contract has every route that a key can use', () => {
  const contract = parse(
    readFileSync(join(import.meta.dirname, '..', 'api', 'openapi.yaml'), 'utf8')
  ) as { readonly paths: Readonly<Record<string, object>> }
  const named = new Set(
    Object.entries(contract.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map(
        (method) => `${method.toUpperCase()} ${path.replaceAll(/\{\w+\}/g, ':x')}`
      )
    )
  )
  const missing = Object.entries(AGENT_ROUTES)
    .filter(([, { needs }]) => needs !== 'person')
    .map(([route]) => route.replaceAll(/:\w+/g, ':x'))
    .filter((route) => !named.has(route))
  expect(missing).toEqual([])
})

test('#315 AG-1 the settings of the agents have defaults, and a wrong one names itself', () => {
  expect(defaultConfig.agents).toEqual({ enabled: true, maxDays: 365, writes: 60 })
  const set = (env: Record<string, string>) =>
    loadConfig(new Map(), { COFORMS_CONFIG: '/nowhere', ...env }).agents
  expect(set({ COFORMS_AGENTS: 'false' }).enabled).toBe(false)
  expect(set({ COFORMS_AGENTS_MAX_DAYS: '30' }).maxDays).toBe(30)
  expect(() => set({ COFORMS_AGENTS: 'maybe' })).toThrow(/agents\.enabled/)
  expect(() => set({ COFORMS_AGENTS_MAX_DAYS: '0' })).toThrow(/agents\.maxDays/)
})
