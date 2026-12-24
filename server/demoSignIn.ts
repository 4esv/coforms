// Issue #291, ID-7, ADR 0016: the sign-in of a demo server. In place of the
// identity provider it serves a page that lists the demo people, and one tap
// opens a session as that person. The page needs no script. An optional key
// keeps a public address from being open to everyone; the server never logs it
// and the cookie holds only a proof of it.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { setCookie } from 'hono/cookie'
import type { Pool } from 'pg'
import type { Config } from './config.js'
import { createBrowserSession, revokeSession, type SessionRow, upsertPrincipal } from './db.js'
import {
  type DirectoryGroup,
  type DirectoryUser,
  isDemo,
  listDirectoryGroups,
  listDirectoryUsers,
  signInGroups,
} from './directory.js'
import { ownOrigin } from './guard.js'
import { clientReader, createLimiter, tooMany } from './limits.js'

/** One demo person as the chooser and the session show them (ID-7). */
export type DemoPerson = {
  readonly id: string
  readonly displayName: string
  readonly title?: string
}

/** One part of the chooser: the people without a group, or one group. */
export type DemoSection = { readonly name?: string; readonly people: readonly DemoPerson[] }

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

/**
 * The chooser's sections: people without a group first, then each group with
 * the people whose first group it is, so nobody is listed twice.
 */
export function demoSections(
  users: readonly DirectoryUser[],
  groups: readonly DirectoryGroup[]
): readonly DemoSection[] {
  const active = users.filter(isActive)
  const groupOf = new Map<string, string>()
  for (const group of groups) {
    for (const member of group.members) {
      if (!groupOf.has(member.id)) groupOf.set(member.id, group.id)
    }
  }
  return [
    { people: active.filter((user) => !groupOf.has(user.id)).map(personOf) },
    ...groups.map((group) => ({
      name: group.name,
      people: active.filter((user) => groupOf.get(user.id) === group.id).map(personOf),
    })),
  ].filter((section) => section.people.length > 0)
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

/** Serve the chooser and the choice (ID-7). A server with Keycloak passes every route on. */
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
  const chooser = (returnTo: string): string =>
    `/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`

  app.get('/api/v1/auth/login', async (c, next) => {
    if (!isDemo(config)) return next()
    const target = splitKey(lent.returnTo(c.req.query('returnTo')))
    const key = c.req.query('key') ?? target.key
    const refused = mayTry(c, key)
    if (refused !== undefined) return refused
    if (key !== undefined && keyOk(c, key)) {
      // The key leaves the address at once, so no history or link keeps it.
      keepKey(c)
      return c.redirect(chooser(target.returnTo), 303)
    }
    const session = await lent.session(c)
    if (session === undefined && !keyOk(c, undefined)) {
      return page(c, keyPage(target.returnTo, key !== undefined), 401)
    }
    const [users, groups] = await Promise.all([
      listDirectoryUsers(config),
      listDirectoryGroups(config),
    ])
    return page(
      c,
      chooserPage(demoSections(users, groups), {
        returnTo: target.returnTo,
        ...(session === undefined
          ? {}
          : { current: session.principalId, csrfToken: session.csrfToken }),
      })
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
      if (form) return page(c, keyPage(returnTo, true), 401)
      return c.json({ error: 'the demo key is missing or wrong', code: 'demo-key' }, 403)
    }
    if (body.principal === undefined) {
      if (!form) return c.json({ error: 'the body names no principal' }, 400)
      // The key page posts only the key; the chooser follows.
      if (session === undefined) keepKey(c)
      return c.redirect(chooser(returnTo), 303)
    }
    const csrfToken = c.req.header('x-csrf-token') ?? body.csrfToken
    if (session !== undefined && csrfToken !== session.csrfToken) {
      // An old tab holds the token of the previous person. It gets a fresh page.
      if (form) return c.redirect(chooser(returnTo), 303)
      return c.json({ error: 'the CSRF token is missing or invalid' }, 403)
    }
    const person = demoPersonNamed(await listDirectoryUsers(config), body.principal)
    if (person === undefined) {
      if (form) return c.redirect(chooser(returnTo), 303)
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

/** Answer one page. It runs no script, loads nothing and is not framed or cached. */
function page(c: Context, html: string, status: 200 | 401 = 200): Response {
  c.header(
    'content-security-policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  )
  c.header('referrer-policy', 'same-origin')
  c.header('cache-control', 'no-store')
  return c.html(html, status)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** The page that lists the demo people. */
export function chooserPage(
  sections: readonly DemoSection[],
  options: {
    readonly returnTo: string
    readonly current?: string
    readonly csrfToken?: string
  }
): string {
  const row = (person: DemoPerson): string => {
    const now = person.id === options.current
    return `<li><button name="principal" value="${escapeHtml(person.id)}"${now ? ' aria-current="true"' : ''}>
<span class="name">${escapeHtml(person.displayName)}</span>
${person.title === undefined ? '' : `<span class="title">${escapeHtml(person.title)}</span>`}${now ? '\n<span class="now">Acting as</span>' : ''}
</button></li>`
  }
  const list = sections
    .map(
      (section) =>
        `${section.name === undefined ? '' : `<h2>${escapeHtml(section.name)}</h2>\n`}<ul>${section.people.map(row).join('\n')}</ul>`
    )
    .join('\n')
  const body =
    sections.length === 0
      ? '<p>The demo has no people yet. Run <code>coforms seed demo</code>, then reload this page.</p>'
      : `<form method="post" action="/api/v1/auth/demo">
<input type="hidden" name="returnTo" value="${escapeHtml(options.returnTo)}">
${options.csrfToken === undefined ? '' : `<input type="hidden" name="csrfToken" value="${escapeHtml(options.csrfToken)}">\n`}${list}
</form>`
  return layout(
    'Choose who to act as',
    `<p>These people are invented. Switch between them at any time to see each side of a form.</p>
${body}`
  )
}

/** The page that asks for the demo key. */
export function keyPage(returnTo: string, wrong: boolean): string {
  return layout(
    'Enter the demo key',
    `<form method="post" action="/api/v1/auth/demo">
<input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">
<label for="key">Key</label>
<input id="key" name="key" type="password" autocomplete="off" required autofocus${wrong ? ' aria-invalid="true" aria-describedby="wrong"' : ''}>
${wrong ? '<p id="wrong" class="error">That key is not right. Ask the person who sent you the link.</p>\n' : ''}<button class="go">Continue</button>
</form>`
  )
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} - CoForms demo</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="demo">CoForms demo</p>
<h1>${title}</h1>
${body}
</main>
</body>
</html>`
}

/** The look of the interface (interface/app/app.css), in the little these pages need. */
const STYLE = `
:root{color-scheme:light dark;--ground:#fff;--ink:#16181d;--quiet:#5a606b;--rule:#d9dce1;--action:#1f4fd8;--on-action:#fff;--tab:#fdf3a7;--on-tab:#16181d;--error:#b3261e}
@media (prefers-color-scheme:dark){:root{--ground:#121419;--ink:#eceef2;--quiet:#a2a8b4;--rule:#2f343d;--action:#8fb0ff;--on-action:#121419;--tab:#4a4317;--on-tab:#f6efc4;--error:#ffb4ab}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.45 system-ui,sans-serif}
main{max-width:34rem;margin:0 auto;padding:24px 16px 48px}
h1{font-size:24px;line-height:1.25;margin:12px 0 8px}
h2{font-size:13px;font-weight:600;color:var(--quiet);margin:24px 0 4px}
p{margin:0 0 16px}
.demo{display:inline-block;margin:0;padding:2px 8px;background:var(--tab);color:var(--on-tab);font-size:13px}
ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--rule)}
li{border-bottom:1px solid var(--rule)}
button{font:inherit;color:inherit;cursor:pointer}
li button{display:grid;grid-template-columns:1fr auto;column-gap:12px;align-items:center;width:100%;min-height:56px;padding:8px;border:0;background:none;text-align:left}
li button:hover{background:color-mix(in srgb,var(--action) 8%,transparent)}
:focus-visible{outline:2px solid var(--action);outline-offset:-2px}
.name{font-weight:600}
.title{grid-column:1;color:var(--quiet);font-size:13px}
.now{grid-column:2;grid-row:1/3;color:var(--quiet);font-size:13px}
label{display:block;font-weight:600;margin-bottom:4px}
input[type=password]{display:block;width:100%;min-height:44px;padding:8px 12px;margin-bottom:12px;border:1px solid var(--quiet);border-radius:6px;background:var(--ground);color:var(--ink);font:inherit;font-size:16px}
.go{min-height:44px;padding:8px 16px;border:0;border-radius:6px;background:var(--action);color:var(--on-action);font-weight:600}
.error{color:var(--error)}
code{font-family:ui-monospace,monospace;font-size:13px}
`
