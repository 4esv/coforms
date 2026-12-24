import type { Pool } from 'pg'
import { expect, test } from 'vitest'
import { type Config, defaultConfig } from './config.js'
import {
  demoKeyProof,
  demoPersonNamed,
  nameByPeople,
  organizationName,
  sameOrigin,
  sameSecret,
  signInPeople,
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

test('#291 the sign-in page names each active person once, the main ones first and by what they do', () => {
  const listed = signInPeople([
    ...people,
    user('robert', 'Robert Lindqvist', { title: 'Director of Finance' }),
    user('monica', 'Monica Alvarez', { title: 'Department Administrator, Civil Engineering' }),
    user('other', 'Diane Kaplan', { title: 'Student' }),
  ])
  expect(listed.map((person) => person.id)).toEqual([
    'monica',
    'robert',
    'ana',
    'other',
    'lee',
    'sam',
  ])
  expect(listed.map((person) => person.does !== undefined)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
  ])
})

test('#291 an id, an address or a full name names a person; a shared name and a disabled person do not', () => {
  expect(demoPersonNamed(people, 'sam')?.id).toBe('sam')
  expect(demoPersonNamed(people, 'ANA@demo.local')?.id).toBe('ana')
  expect(demoPersonNamed(people, ' lee park ')?.id).toBe('lee')
  expect(demoPersonNamed(people, 'gone')).toBeUndefined()
  expect(demoPersonNamed([...people, user('ana-2', 'Ana Ruiz')], 'Ana Ruiz')).toBeUndefined()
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

test('#291 a demo with a key names nobody before the key, and sends the visitor to the page', async () => {
  const app = createApp(
    { ...demo, identity: { provider: 'demo', demoKey: 'sesame' } },
    store('demo', true)
  )
  const options = await app.request('/api/v1/auth/options')
  expect(await options.json()).toEqual({ provider: 'demo', organization: '', needsKey: true })
  const give = (key: string) =>
    app.request('/api/v1/auth/demo/key', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    })
  expect((await give('guess')).status).toBe(403)
  const right = await give('sesame')
  expect(right.status).toBe(204)
  expect(right.headers.get('set-cookie')).not.toContain('sesame')
  const wrong = await app.request('/api/v1/auth/login?returnTo=/requests&key=guess')
  expect(wrong.status).toBe(303)
  expect(wrong.headers.get('location')).toBe('/sign-in?returnTo=%2Frequests&problem=key')
  expect(wrong.headers.get('set-cookie')).toBeNull()
})

test('ID-7 the link of a first visit loses its key before the page loads', async () => {
  const keyed: Config = { ...demo, identity: { provider: 'demo', demoKey: 'sesame' } }
  const app = createApp(keyed, store('demo', true))
  const visit = await app.request('/requests/REQ-1042?key=sesame&panel=files')
  expect(visit.status).toBe(303)
  const login = String(visit.headers.get('location'))
  expect(login.startsWith('/api/v1/auth/login?returnTo=')).toBe(true)
  const page = await app.request(login)
  const back = encodeURIComponent('/requests/REQ-1042?panel=files')
  expect(page.headers.get('location')).toBe(`/sign-in?returnTo=${back}`)
  expect(page.headers.get('set-cookie')).toContain(demoKeyProof('sesame'))
  const open = createApp(demo, store('demo', true))
  expect((await open.request('/requests?key=sesame')).status).not.toBe(303)
})

test('ID-2 another installation says that it signs in with its provider', async () => {
  const app = createApp(defaultConfig, store('keycloak', true))
  const options = await app.request('/api/v1/auth/options')
  expect(await options.json()).toEqual({ provider: 'sso', organization: '' })
  const back = await app.request('/api/v1/auth/callback', { headers: { accept: 'text/html' } })
  expect(back.headers.get('location')).toBe('/sign-in?problem=failed')
  expect((await app.request('/api/v1/auth/callback')).status).toBe(400)
})

test('ID-7 only the demo that holds the university has its name', async () => {
  expect(await organizationName(defaultConfig)).toBe('')
  expect(await organizationName({ ...demo, organization: 'Example Works' })).toBe('Example Works')
  const monica = user('monica', 'Monica Alvarez', {
    title: 'Department Administrator, Civil Engineering',
  })
  expect(nameByPeople(signInPeople([monica]))).toBe('Harrowfield State University')
  expect(nameByPeople(signInPeople([user('ada', 'Ada Byron')]))).toBe('')
})
