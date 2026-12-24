// Issue #291, ID-7, ADR 0016, ADR 0025: the sign-in of a demo server. In place
// of the identity provider it sends the visitor to the page `/sign-in` of the
// interface, which lists the demo people, and one press opens a session as that
// person. An optional key keeps a public address from being open to everyone;
// the server never logs it and the cookie holds only a proof of it.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { setCookie } from 'hono/cookie'
import type { Pool } from 'pg'
import type { Config } from './config.js'
import { createBrowserSession, revokeSession, type SessionRow, upsertPrincipal } from './db.js'
import { MAIN_PEOPLE, ORGANIZATION, PEOPLE } from './demo/people.js'
import { type DirectoryUser, isDemo, listDirectoryUsers, signInGroups } from './directory.js'
import { ownOrigin } from './guard.js'
import { clientReader, createLimiter, tooMany } from './limits.js'

/** One demo person as the chooser and the session show them (ID-7). */
export type DemoPerson = {
  readonly id: string
  readonly displayName: string
  readonly title?: string
}

/** One person as the sign-in page shows them: `does` on the few that a visitor starts as. */
export type SignInPerson = DemoPerson & { readonly does?: string }

/** What the sign-in page needs before anybody has a session (`GET /api/v1/auth/options`). */
export type SignInOptions = {
  readonly provider: 'sso' | 'demo'
  /** The name of the organization, or empty when the installation has none. */
  readonly organization: string
  /** The demo asks for its key first, so it names nobody yet. */
  readonly needsKey?: boolean
  readonly people?: readonly SignInPerson[]
}

/** The demo organization names itself where its people are; a demo without them has no name. */
export function nameByPeople(people: readonly SignInPerson[]): string {
  return people.some((person) => person.does !== undefined) ? ORGANIZATION : ''
}

/** The name of the organization that a session shows: the configured one, or that of the demo. */
export async function organizationName(config: Config): Promise<string> {
  if (config.organization !== '' || !isDemo(config)) return config.organization
  return nameByPeople(signInPeople(await listDirectoryUsers(config)))
}

/** What the routes of the server lend to this one. */
type Lent = {
  readonly session: (c: Context) => Promise<SessionRow | undefined>
  readonly answer: (c: Context, session: SessionRow) => Promise<Response>
  readonly returnTo: (value: string | undefined) => string
}

/** How long the proof of the key lives in the browser, in seconds. */
const KEY_COOKIE_SECONDS = 30 * 24 * 3600

/** The people a visitor may become: every active person, in directory order. */
export async function demoPeople(config: Config): Promise<readonly DemoPerson[]> {
  return (await listDirectoryUsers(config)).filter(isActive).map(personOf)
}

function isActive(user: DirectoryUser): boolean {
  return user.status === 'active'
}

function personOf(user: DirectoryUser): DemoPerson {
  return {
    id: user.id,
    displayName: user.displayName,
    ...(user.title === undefined ? {} : { title: user.title }),
  }
}

/** What each main person of the demo organization does, by name and title. */
const DOES: ReadonlyMap<string, string> = new Map(
  MAIN_PEOPLE.flatMap(({ key, does }) => {
    const person = PEOPLE.find((one) => one.key === key)
    return person === undefined ? [] : [[`${person.displayName}, ${person.title}`, does] as const]
  })
)

/** The people of the sign-in page: the ones that a visitor starts as first, then everybody by name. */
export function signInPeople(users: readonly DirectoryUser[]): readonly SignInPerson[] {
  const order = [...DOES.keys()]
  const nameOf = (person: DemoPerson): string => `${person.displayName}, ${person.title}`
  return users
    .filter(isActive)
    .map(personOf)
    .map((person) => {
      const does = DOES.get(nameOf(person))
      return does === undefined ? person : { ...person, does }
    })
    .sort((a, b) => {
      const [first, second] = [order.indexOf(nameOf(a)), order.indexOf(nameOf(b))]
      if (first >= 0 && second >= 0) return first - second
      if (first >= 0 || second >= 0) return second - first
      return a.displayName.localeCompare(b.displayName)
    })
}

/** The person that an id, an address or a full name names. Two people with one name match nobody. */
export function demoPersonNamed(
  users: readonly DirectoryUser[],
  named: string
): DirectoryUser | undefined {
  const active = users.filter(isActive)
  const text = named.trim().toLowerCase()
  const byName = active.filter((user) => user.displayName.toLowerCase() === text)
  return (
    active.find((user) => user.id === named) ??
    active.find((user) => user.email.toLowerCase() === text) ??
    (byName.length === 1 ? byName[0] : undefined)
  )
}

/** Compare two secrets without telling how much of them matches. */
export function sameSecret(left: string, right: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(left), digest(right))
}

/** What the cookie holds: a proof of the key, never the key. */
export function demoKeyProof(key: string): string {
  return createHmac('sha256', key).update('coforms demo key').digest('hex')
}

/**
 * Whether a state-changing request comes from a page of this server, so
 * another site cannot sign a visitor in. A browser always names the origin of
 * a post; a client that is not a browser sends neither header.
 */
export function sameOrigin(headers: Headers, publicUrl: string): boolean {
  const site = headers.get('sec-fetch-site')
  return site === null ? ownOrigin(headers, publicUrl) : site === 'same-origin'
}

/** Take a demo key out of a return path, so an address like `/?key=x` works and does not keep it. */
export function splitKey(returnTo: string): { readonly key?: string; readonly returnTo: string } {
  const url = new URL(returnTo, 'http://local.invalid')
  const key = url.searchParams.get('key')
  if (key === null) return { returnTo }
  url.searchParams.delete('key')
  return { key, returnTo: `${url.pathname}${url.search}${url.hash}` }
}

/**
 * Take the key out of the link of a first visit before the page loads. No file
 * of the page is then asked for with the key in its Referer, and the page never
 * holds it. Mount this before the interface, which answers every address.
 */
export function mountKeyLink(app: Hono, config: Config): void {
  if (!isDemo(config) || config.identity.demoKey === '') return
  app.get('*', async (c, next) => {
    if (c.req.query('key') === undefined || c.req.path.startsWith('/api/')) return next()
    const { pathname, search } = new URL(c.req.url)
    c.header('cache-control', 'no-store')
    c.header('referrer-policy', 'no-referrer')
    const returnTo = new URLSearchParams({ returnTo: `${pathname}${search}` })
    return c.redirect(`/api/v1/auth/login?${returnTo}`, 303)
  })
}

/** Serve the choice of a person (ID-7). A server with Keycloak passes every sign-in route on. */
export function mountDemoSignIn(app: Hono, config: Config, pool: Pool, lent: Lent): void {
  const keyCookie = `${config.session.cookieName}_demo_key`
  const { demoKey } = config.identity
  const cookie = {
    httpOnly: true,
    secure: config.publicUrl.startsWith('https://'),
    sameSite: 'Lax',
    path: '/',
  } as const

  const keyOk = (c: Context, key: string | undefined): boolean => {
    if (demoKey === '') return true
    if (key !== undefined && sameSecret(key, demoKey)) return true
    const proof = cookieOf(c.req.header('cookie'), keyCookie)
    return proof !== undefined && sameSecret(proof, demoKeyProof(demoKey))
  }
  // A wrong key counts. While a client waits, the right key is refused too, or
  // the answer would tell a guesser which one it was.
  const tries = createLimiter(config.limits.keyTries, config.limits.keyTriesTotal)
  const clientOf = clientReader(config.limits)
  const mayTry = (c: Context, key: string | undefined): Response | undefined => {
    if (demoKey === '' || key === undefined) return undefined
    const client = clientOf(c)
    const right = sameSecret(key, demoKey)
    const seconds = right ? tries.wait(client) : tries.take(client)
    return seconds === 0 ? undefined : tooMany(c, seconds, 'tries of the demo key')
  }
  const keepKey = (c: Context): void => {
    if (demoKey === '') return
    setCookie(c, keyCookie, demoKeyProof(demoKey), { ...cookie, maxAge: KEY_COOKIE_SECONDS })
  }
  /** The sign-in page of the interface, which reads what it shows from `auth/options`. */
  const signInPage = (returnTo: string, problem?: 'key'): string =>
    `/sign-in?${new URLSearchParams({ returnTo, ...(problem === undefined ? {} : { problem }) })}`

  app.get('/api/v1/auth/options', async (c) => {
    c.header('cache-control', 'no-store')
    const { organization } = config
    if (!isDemo(config)) {
      return c.json({ provider: 'sso', organization } satisfies SignInOptions)
    }
    if ((await lent.session(c)) === undefined && !keyOk(c, undefined)) {
      return c.json({ provider: 'demo', organization, needsKey: true } satisfies SignInOptions)
    }
    const people = signInPeople(await listDirectoryUsers(config))
    return c.json({
      provider: 'demo',
      organization: organization || nameByPeople(people),
      people,
    } satisfies SignInOptions)
  })

  app.get('/api/v1/auth/login', async (c, next) => {
    if (!isDemo(config)) return next()
    const target = splitKey(lent.returnTo(c.req.query('returnTo')))
    const key = c.req.query('key') ?? target.key
    const refused = mayTry(c, key)
    if (refused !== undefined) return refused
    // The key leaves the address at once, so no history or link keeps it.
    const right = key !== undefined && keyOk(c, key)
    if (right) keepKey(c)
    return c.redirect(
      signInPage(target.returnTo, key !== undefined && !right ? 'key' : undefined),
      303
    )
  })

  // The two routes that need an identity provider do not exist on a demo server.
  app.get('/api/v1/auth/cli', async (c, next) => {
    if (!isDemo(config)) return next()
    const error = 'this server runs a demo; choose a person with coforms login --as <name>'
    return c.json({ error }, 404)
  })
  app.get('/api/v1/auth/callback', async (c, next) =>
    isDemo(config) ? c.json({ error: 'not found' }, 404) : next()
  )

  // The key alone, before anybody is chosen: the cookie keeps its proof.
  app.post('/api/v1/auth/demo/key', async (c) => {
    if (!isDemo(config)) return c.json({ error: 'not found' }, 404)
    if (!sameOrigin(c.req.raw.headers, config.publicUrl)) {
      return c.json({ error: 'the request comes from another origin' }, 403)
    }
    const { key } = await readBody(c, false)
    const refused = mayTry(c, key)
    if (refused !== undefined) return refused
    if (key === undefined || !keyOk(c, key)) {
      return c.json({ error: 'the demo key is missing or wrong', code: 'demo-key' }, 403)
    }
    keepKey(c)
    return c.body(null, 204)
  })

  app.post('/api/v1/auth/demo', async (c) => {
    if (!isDemo(config)) return c.json({ error: 'not found' }, 404)
    if (!sameOrigin(c.req.raw.headers, config.publicUrl)) {
      return c.json({ error: 'the request comes from another origin' }, 403)
    }
    const form = c.req.header('content-type')?.startsWith('application/json') !== true
    const body = await readBody(c, form)
    const returnTo = lent.returnTo(body.returnTo)
    const refused = mayTry(c, body.key)
    if (refused !== undefined) return refused
    const session = await lent.session(c)
    if (session === undefined && !keyOk(c, body.key)) {
      if (form) return c.redirect(signInPage(returnTo, 'key'), 303)
      return c.json({ error: 'the demo key is missing or wrong', code: 'demo-key' }, 403)
    }
    if (body.principal === undefined) {
      if (!form) return c.json({ error: 'the body names no principal' }, 400)
      // The form of the key posts only the key; the people follow.
      if (session === undefined) keepKey(c)
      return c.redirect(signInPage(returnTo), 303)
    }
    const csrfToken = c.req.header('x-csrf-token') ?? body.csrfToken
    if (session !== undefined && csrfToken !== session.csrfToken) {
      // An old tab holds the token of the previous person. It gets a fresh page.
      if (form) return c.redirect(signInPage(returnTo), 303)
      return c.json({ error: 'the CSRF token is missing or invalid' }, 403)
    }
    const person = demoPersonNamed(await listDirectoryUsers(config), body.principal)
    if (person === undefined) {
      if (form) return c.redirect(signInPage(returnTo), 303)
      return c.json({ error: `the demo directory holds no active person ${body.principal}` }, 404)
    }
    await upsertPrincipal(pool, {
      id: person.id,
      displayName: person.displayName,
      email: person.email,
      groups: await signInGroups(config, person.id),
    })
    const now = Date.now()
    if (session !== undefined) await revokeSession(pool, session.id, now)
    const opened = await createBrowserSession(pool, {
      principalId: person.id,
      at: now,
      expiresAt: now + config.session.absoluteHours * 3_600_000,
    })
    setCookie(c, config.session.cookieName, opened.id, {
      ...cookie,
      maxAge: config.session.absoluteHours * 3600,
    })
    return form ? c.redirect(returnTo, 303) : lent.answer(c, opened)
  })
}

/** The text fields of a JSON body or a form post. */
async function readBody(
  c: Context,
  form: boolean
): Promise<{
  readonly principal?: string
  readonly key?: string
  readonly returnTo?: string
  readonly csrfToken?: string
}> {
  const body: unknown = await (form ? c.req.parseBody() : c.req.json()).catch(() => ({}))
  if (typeof body !== 'object' || body === null) return {}
  return Object.fromEntries(
    Object.entries(body).filter(([, value]) => typeof value === 'string' && value !== '')
  )
}

/** The value of one cookie, or undefined. */
function cookieOf(header: string | undefined, name: string): string | undefined {
  return header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}
