import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createUser, json, keycloakAdminToken, passwordToken, readSession } from './auth.js'
import { databaseUrlForRun, freePort, type TestConfig, testConfig } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #72, ID-4, S08, A8, I8: identity against the real stack. The directory
// id names a person and a group everywhere. A person whose name and email
// address change keeps the held task, the grants and the events; the next
// person with that name and that address gets none of them; and a group grant
// follows the id of the group, whatever name a token carries.

const RUN = randomUUID().slice(0, 8)
const ADMIN_EMAIL = `id4-admin-${RUN}@test.local`
const PASSWORD = 'id4-test-password'
const SLUG = `id4-flow-${RUN}`
const MAPPED_CLIENT = { clientId: `id4-mapped-${RUN}`, clientSecret: 'id4-mapped-secret' }

type Setup = {
  readonly config: TestConfig
  readonly dir: string
  readonly publicUrl: string
  readonly adminToken: string
  readonly adminId: string
  readonly service: CoformsProcess
}

type Person = { readonly id: string; readonly email: string; readonly token: string }

type SessionView = {
  readonly principal: {
    readonly id: string
    readonly displayName: string
    readonly email?: string
    readonly groups: readonly string[]
  }
}

let setup: Setup | undefined
let setupError: unknown

beforeAll(async () => {
  try {
    const config = testConfig()
    const dir = mkdtempSync(join(tmpdir(), 'coforms-id4-'))
    const publicUrl = `http://127.0.0.1:${await freePort()}`
    const options: Record<string, string> = {
      config: join(dir, 'coforms.toml'),
      'database-url': databaseUrlForRun(config.databaseUrl),
      'public-url': publicUrl,
      'admin-email': ADMIN_EMAIL,
      'admin-password': PASSWORD,
      'keycloak-url': config.keycloakUrl,
      'keycloak-realm': config.realm,
      'keycloak-admin-user': config.keycloakAdmin,
      'keycloak-admin-password': config.keycloakAdminPassword,
      'smtp-url': config.smtpUrl,
      'mail-from': config.mailFrom,
    }
    const args = Object.entries(options).flatMap(([name, value]) => [`--${name}`, value])
    const service = await startCoforms(['init', ...args, '--no-open'], publicUrl)
    const adminToken = await passwordToken(config, ADMIN_EMAIL, PASSWORD)
    const adminId = (await readSession(publicUrl, adminToken)).principal.id
    setup = { config, dir, publicUrl, adminToken, adminId, service }

    // A client whose tokens carry the group names, as the group membership
    // mapper of Keycloak writes them. Its own client keeps the shared one as is.
    await keycloak('/clients', 'POST', {
      clientId: MAPPED_CLIENT.clientId,
      secret: MAPPED_CLIENT.clientSecret,
      directAccessGrantsEnabled: true,
      protocolMappers: [
        {
          name: 'groups',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-group-membership-mapper',
          config: {
            'claim.name': 'groups',
            'full.path': 'false',
            'access.token.claim': 'true',
            'id.token.claim': 'true',
            'userinfo.token.claim': 'true',
          },
        },
      ],
    })
  } catch (error) {
    setupError = error
  }
}, 180_000)

afterAll(async () => {
  await setup?.service.stop()
  if (setup !== undefined) rmSync(setup.dir, { recursive: true, force: true })
})

function requireSetup(): Setup {
  if (setup === undefined) throw setupError ?? new Error('integration: the setup did not run')
  return setup
}

/** One call to the Keycloak Admin API of the test realm, as the directory's administrator. */
async function keycloak(path: string, method: string, body?: unknown): Promise<Response> {
  const { config } = requireSetup()
  const response = await fetch(
    `${config.keycloakUrl}/admin/realms/${encodeURIComponent(config.realm)}${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${await keycloakAdminToken(config)}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }
  )
  if (!response.ok) {
    throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`)
  }
  return response
}

/** Create one directory user and sign the user in. */
async function person(username: string, email: string, first: string, last: string) {
  const { config, publicUrl } = requireSetup()
  const id = await createUser(config, await keycloakAdminToken(config), {
    username,
    email,
    firstName: first,
    lastName: last,
    password: PASSWORD,
  })
  const token = await passwordToken(config, username, PASSWORD)
  await readSession(publicUrl, token)
  return { id, email, token } satisfies Person
}

/** Create one directory group with one member and return its id. */
async function groupWith(name: string, member: string): Promise<string> {
  const created = await keycloak('/groups', 'POST', { name })
  const id = created.headers.get('location')?.split('/').pop() ?? ''
  await keycloak(`/users/${member}/groups/${id}`, 'PUT')
  return id
}

function api(token: string, path: string, body?: unknown, method = 'POST'): Promise<Response> {
  return fetch(`${requireSetup().publicUrl}${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { method, body: JSON.stringify(body) }),
  })
}

/** Post one client intent as one person (ADR 0010). */
function intent(who: { id: string; token: string }, type: string, payload: unknown) {
  return api(who.token, '/api/v1/operations', {
    id: randomUUID(),
    type,
    at: Date.now(),
    actor: who.id,
    payload,
  })
}

async function ok(response: Response): Promise<void> {
  expect(response.ok, `${response.status} ${await response.clone().text()}`).toBe(true)
}

function admin(): { id: string; token: string } {
  const { adminId, adminToken } = requireSetup()
  return { id: adminId, token: adminToken }
}

async function grant(principal: string, resource: string, scopes: string[]): Promise<void> {
  await ok(await intent(admin(), 'config.grant.changed@1', { principal, resource, scopes }))
}

async function publish(slug: string, reviewer: string): Promise<void> {
  const { token } = admin()
  const definition = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }] },
      { key: 'review', targets: [{ user: reviewer }], outcomes: ['approve'] },
    ],
  }
  await ok(await api(token, '/api/v1/flows', { slug, title: slug }))
  await ok(await api(token, `/api/v1/flows/${slug}/draft`, { version: 1, definition }, 'PUT'))
  await ok(await api(token, `/api/v1/flows/${slug}/publish`, { version: 1 }))
}

function start(who: { id: string; token: string }, slug: string, instanceId = randomUUID()) {
  return intent(who, 'instance.started@1', { flow: slug, instanceId, values: {} })
}

async function versionOf(token: string, instanceId: string): Promise<number> {
  const response = await api(token, `/api/v1/instances/${instanceId}`)
  return (await json<{ version: number }>(response, `reading ${instanceId}`)).version
}

test('#72 ID-4 a person whose name and address change keeps the task, the grants and the events, and the next holder of both gets none', async () => {
  const { config, publicUrl } = requireSetup()
  const before = `riley-${RUN}@test.local`
  const after = `riley-new-${RUN}@test.local`
  const riley = await person(`riley-${RUN}`, before, 'Riley', 'Moss')
  await publish(SLUG, riley.id)
  await grant(riley.id, `flow:${SLUG}`, ['instance.start'])
  await grant(riley.id, `flow:${SLUG}/step:review`, ['step.outcome:approve'])
  const instanceId = randomUUID()
  await ok(await start(riley, SLUG, instanceId))
  await ok(await intent(riley, 'instance.submitted@1', { instanceId, version: 0, values: {} }))
  const expectedVersion = await versionOf(riley.token, instanceId)
  await ok(await intent(riley, 'step.claimed@1', { instanceId, expectedVersion }))

  // The directory renames the person and gives a newcomer the old name and address.
  const user = await (await keycloak(`/users/${riley.id}`, 'GET')).json()
  const renamed = { ...user, firstName: 'Rowan', lastName: 'Vale', email: after }
  await keycloak(`/users/${riley.id}`, 'PUT', renamed)
  const newcomer = await person(`riley-2-${RUN}`, before, 'Riley', 'Moss')

  const token = await passwordToken(config, after, PASSWORD)
  const session = await json<SessionView>(await api(token, '/api/v1/session'), 'the session')
  expect(session.principal).toMatchObject({
    id: riley.id,
    displayName: 'Rowan Vale',
    email: after,
  })

  expect(newcomer.id).not.toBe(riley.id)
  expect((await start(newcomer, SLUG)).status).toBe(403)
  expect((await api(newcomer.token, `/api/v1/instances/${instanceId}`)).status).toBe(403)
  const version = await versionOf(token, instanceId)
  const approve = { instanceId, version, outcome: 'approve', values: {} }
  expect((await intent(newcomer, 'step.completed@1', approve)).ok).toBe(false)

  await ok(await intent({ id: riley.id, token }, 'step.completed@1', approve))
  await ok(await start({ id: riley.id, token }, SLUG))
  const log = await json<{ type: string; actor?: string; payload: { instanceId?: string } }[]>(
    await api(admin().token, '/api/v1/log'),
    `the log of ${publicUrl}`
  )
  const actors = log
    .filter((event) => event.payload.instanceId === instanceId)
    .filter((event) => ['step.claimed@1', 'step.completed@1'].includes(event.type))
    .map((event) => event.actor)
  expect(actors).toEqual([riley.id, riley.id])
})

test('#72 ID-4 a token that carries group names grants by the group id only', async () => {
  const { config } = requireSetup()
  const slug = `id4-group-${RUN}`
  const member = await person(`member-${RUN}`, `member-${RUN}@test.local`, 'Mo', 'Member')
  const other = await person(`other-${RUN}`, `other-${RUN}@test.local`, 'Ollie', 'Other')
  const group = await groupWith(`Students-${RUN}`, member.id)
  // Another group takes the id of the first one as its name.
  await groupWith(group, other.id)
  await publish(slug, member.id)
  await grant(`group:${group}`, `flow:${slug}`, ['instance.start'])

  const mapped = { ...config, ...MAPPED_CLIENT }
  const memberToken = await passwordToken(mapped, `member-${RUN}`, PASSWORD)
  const otherToken = await passwordToken(mapped, `other-${RUN}`, PASSWORD)
  const refused = await start({ id: other.id, token: otherToken }, slug)
  const allowed = await start({ id: member.id, token: memberToken }, slug)
  expect({ member: allowed.status, other: refused.status }).toEqual({ member: 201, other: 403 })

  // A rename of the group changes nothing.
  await keycloak(`/groups/${group}`, 'PUT', { name: `Learners-${RUN}` })
  const renamed = await passwordToken(mapped, `member-${RUN}`, PASSWORD)
  await ok(await start({ id: member.id, token: renamed }, slug))
})

test('#72 ID-4 a browser sign-in records the group ids of the directory', async () => {
  const { publicUrl } = requireSetup()
  const email = `browser-${RUN}@test.local`
  const visitor = await person(`browser-${RUN}`, email, 'Bo', 'Browser')
  const group = await groupWith(`Browser-${RUN}`, visitor.id)
  const browser = await chromium.launch()
  try {
    const page = await (await browser.newContext()).newPage()
    await page.goto(publicUrl)
    // The product may show its own page first, whose one button leads to the provider.
    const own = page.locator('[data-sign-in]')
    await page.locator('#username').or(own).first().waitFor({ timeout: 30_000 })
    if ((await own.count()) > 0) await own.click()
    await page.fill('#username', email)
    await page.fill('#password', PASSWORD)
    await page.click('#kc-login')
    await page.locator('[data-account]').first().waitFor({ timeout: 30_000 })
    const session = await page.request.get(`${publicUrl}/api/v1/session`)
    const { principal } = (await session.json()) as SessionView
    expect(principal).toMatchObject({ id: visitor.id, groups: [group] })
  } finally {
    await browser.close()
  }
})
