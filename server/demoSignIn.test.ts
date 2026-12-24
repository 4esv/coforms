import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { type Config, defaultConfig } from './config.js'
import {
  chooserPage,
  demoKeyProof,
  demoPersonNamed,
  demoSections,
  sameOrigin,
  sameSecret,
  splitKey,
} from './demoSignIn.js'
import { type DirectoryUser, storeRefusal } from './directory.js'
import { createApp } from './http.js'

// Issue #291, ID-7, ADR 0016: the pure parts of the demo sign-in, and what a
// server without the demo directory answers on its routes.

const demo: Config = { ...defaultConfig, identity: { provider: 'demo', demoKey: '' } }

function user(id: string, displayName: string, more: Partial<DirectoryUser> = {}): DirectoryUser {
  return { id, displayName, email: `${id}@demo.local`, status: 'active', groups: [], ...more }
}

const people = [
  user('sam', 'Sam Ortiz', { title: 'Student' }),
  user('ana', 'Ana Ruiz'),
  user('lee', 'Lee Park'),
  user('gone', 'Gone Person', { status: 'disabled' }),
]

test('#291 the chooser lists each active person once, under the first group that holds them', () => {
  const member = (id: string) => ({ id, displayName: id, email: '' })
  const sections = demoSections(people, [
    { id: 'g1', name: 'Registrar', members: [member('ana'), member('gone')] },
    { id: 'g2', name: 'Chairs', members: [member('lee'), member('ana')] },
    { id: 'g3', name: 'Empty', members: [] },
  ])
  expect(sections.map((s) => [s.name, s.people.map((p) => p.id)])).toEqual([
    [undefined, ['sam']],
    ['Registrar', ['ana']],
    ['Chairs', ['lee']],
  ])
})

test('#291 an id, an address or a full name names a person; a shared name and a disabled person do not', () => {
  expect(demoPersonNamed(people, 'sam')?.id).toBe('sam')
  expect(demoPersonNamed(people, 'ANA@demo.local')?.id).toBe('ana')
  expect(demoPersonNamed(people, ' lee park ')?.id).toBe('lee')
  expect(demoPersonNamed(people, 'gone')).toBeUndefined()
  expect(demoPersonNamed([...people, user('ana-2', 'Ana Ruiz')], 'Ana Ruiz')).toBeUndefined()
})

test('#291 the page escapes what the directory holds and marks the current person', () => {
  const html = chooserPage([{ people: [{ id: 'x"', displayName: '<b>X</b>', title: 'A & B' }] }], {
    returnTo: '/?a="',
    current: 'x"',
    csrfToken: 'token-1',
  })
  expect(html).not.toContain('<b>X')
  expect(html).toContain('A &amp; B')
  expect(html).toContain('value="/?a=&quot;"')
  expect(html).toContain('aria-current="true"')
  expect(html).toContain('name="csrfToken" value="token-1"')
  expect(chooserPage([], { returnTo: '/' })).toContain('coforms seed demo')
})

test('#291 only a page of this server may post a choice', () => {
  const from = (headers: Record<string, string>) =>
    sameOrigin(new Headers(headers), 'https://demo.example')
  expect(from({ 'sec-fetch-site': 'same-origin' })).toBe(true)
  expect(from({ 'sec-fetch-site': 'same-site', origin: 'https://demo.example' })).toBe(false)
  expect(from({ 'sec-fetch-site': 'cross-site' })).toBe(false)
  expect(from({ origin: 'https://demo.example' })).toBe(true)
  expect(from({ origin: 'http://192.168.1.4:8102', host: '192.168.1.4:8102' })).toBe(true)
  expect(from({ origin: 'https://evil.example', host: 'demo.example' })).toBe(false)
  expect(from({ origin: 'null' })).toBe(false)
  expect(from({})).toBe(true)
})

test('#291 the key leaves the address and the cookie holds no key', () => {
  expect(splitKey('/?key=abc&flow=x')).toEqual({ key: 'abc', returnTo: '/?flow=x' })
  expect(splitKey('/?flow=x')).toEqual({ returnTo: '/?flow=x' })
  expect(sameSecret('abc', 'abc')).toBe(true)
  expect(sameSecret('abc', 'abcd')).toBe(false)
  expect(demoKeyProof('abc')).not.toContain('abc')
})

/** A pool whose store records a provider, or holds a log, or neither. */
function store(provider: string | undefined, used: boolean): Pool {
  return {
    query: async (text: string) =>
      text.includes('from store_identity')
        ? { rows: provider === undefined ? [] : [{ provider }] }
        : { rows: [{ used }] },
  } as unknown as Pool
}

test('#291 a store belongs to the first provider that used it', async () => {
  expect(await storeRefusal(store(undefined, false), demo)).toBeUndefined()
  expect(await storeRefusal(store('demo', true), demo)).toBeUndefined()
  expect(await storeRefusal(store('keycloak', true), defaultConfig)).toBeUndefined()
  expect(await storeRefusal(store(undefined, true), defaultConfig)).toBeUndefined()
  expect(await storeRefusal(store(undefined, true), demo)).toContain('Keycloak installation')
  expect(await storeRefusal(store('keycloak', false), demo)).toContain('Keycloak installation')
  expect(await storeRefusal(store('demo', true), defaultConfig)).toContain('belongs to a demo')
})

test('#291 a Keycloak server has no demo route', async () => {
  const app = createApp(defaultConfig, store('keycloak', true))
  const answer = await app.request('/api/v1/auth/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: 'sam' }),
  })
  expect(answer.status).toBe(404)
  expect(answer.headers.get('set-cookie')).toBeNull()
})
