import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  type Page,
} from 'playwright'
import { expect } from 'vitest'
import type { InstanceView } from '../interface/client/client.js'
import { account, faultsOf } from '../tools/ui/parts.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type Museum, openMuseum, signIn, type Visitor } from './museum.js'
import { startCoforms } from './server.js'

// ADR 0025: a real server with a demo behind it and Chromium in front, for the
// suites that drive the interface through the page objects of tools/ui. The
// people come from the demo directory, so a suite needs PostgreSQL and nothing
// else; integration/identity.test.ts proves the sign-in of Keycloak.

const REPO = join(import.meta.dirname, '..')

/** One person at a browser: the page, the public API as the same person, and what broke. */
export type Seat = {
  readonly page: Page
  readonly api: Visitor
  /** Exceptions, refused scripts and missing files. A suite expects none. */
  readonly faults: readonly string[]
  readonly close: () => Promise<void>
}

export type Stage = {
  readonly origin: string
  readonly sql: Museum['sql']
  readonly cli: Museum['cli']
  readonly as: Museum['as']
  /** A browser of its own for a person, signed in. */
  readonly seat: (person: string, options?: BrowserContextOptions) => Promise<Seat>
  /** A browser of its own where nobody is signed in yet. */
  readonly door: (options?: BrowserContextOptions) => Promise<Omit<Seat, 'api'>>
  readonly stop: () => Promise<void>
}

/** Chromium in front of a server that already runs. */
async function withBrowser(house: Museum): Promise<Stage> {
  if (!existsSync(join(REPO, 'interface', 'dist', 'index.html'))) {
    await house.stop()
    throw new Error('the interface is not built: run `pnpm build:web`')
  }
  let browser: Browser
  try {
    browser = await chromium.launch()
  } catch (error) {
    await house.stop()
    throw error
  }
  const window = (options?: BrowserContextOptions) =>
    browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 }, ...options })
  const pageOf = async (context: BrowserContext): Promise<Page> => {
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    return page
  }
  return {
    ...house,
    door: async (options) => {
      const context = await window(options)
      const page = await pageOf(context)
      return { page, faults: faultsOf(page), close: () => context.close() }
    },
    seat: async (person, options) => {
      const api = await house.as(person)
      const context = await window(options)
      const answer = await context.request.post(`${house.origin}/api/v1/auth/demo`, {
        data: { principal: person },
        headers: { origin: house.origin },
      })
      if (!answer.ok()) throw new Error(`${person}: ${answer.status()} ${await answer.text()}`)
      const page = await pageOf(context)
      return { page, api, faults: faultsOf(page), close: () => context.close() }
    },
    stop: async () => {
      await browser.close()
      await house.stop()
    },
  }
}

/** The university: ten forms and six months of requests (`seed demo --profile organization`). */
export const openUniversity = async (name: string): Promise<Stage> =>
  withBrowser(await openMuseum(name))

/** The people of the course overload story, by what they do in it. */
export type Role = 'starter' | 'advisor' | 'ana' | 'lee' | 'reader'

export type Story = Stage & {
  readonly slug: string
  readonly cast: Readonly<Record<Role, { readonly id: string; readonly displayName: string }>>
  /** The requests of the seed, by the step that each waits on. */
  readonly seeded: (step: string) => string
  /** A new request of the starter at the advisor, or approved and at the registrar. */
  readonly request: (at: 'advisor' | 'registrar') => Promise<string>
}

type Seeded = {
  readonly flow: { readonly slug: string }
  readonly users: readonly {
    readonly id: string
    readonly role: string
    readonly displayName: string
  }[]
  readonly instances: readonly { readonly id: string; readonly step: string }[]
}

/** The course overload story (`seed demo`): four people and one request at each step. */
export async function openStory(name: string): Promise<Story> {
  const databaseUrl = databaseUrlForRun(testDatabaseUrl(), name)
  const database = new URL(databaseUrl).pathname.slice(1)
  const drop = () =>
    queryDatabase(testDatabaseUrl(), `drop database if exists "${database}" with (force)`)
  const directory = mkdtempSync(join(tmpdir(), 'coforms-story-'))
  const origin = `http://127.0.0.1:${await freePort()}`
  const flags = [
    ...['--config', join(directory, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo'],
    ...['--keycloak-url', 'http://127.0.0.1:1'],
  ]
  const cli: Museum['cli'] = (args) => {
    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args, ...flags],
      { cwd: REPO, encoding: 'utf8' }
    )
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }
  let seed: Seeded | undefined
  for (const args of [
    ['init', '--no-serve', '--admin-email', 'admin@demo.local'],
    ['seed', 'demo', '--json'],
  ]) {
    const { status, stdout, stderr } = cli(args)
    if (status !== 0) throw new Error(`${args.join(' ')}: ${stderr}${stdout}`)
    if (args[0] === 'seed') seed = JSON.parse(stdout) as Seeded
  }
  if (seed === undefined) throw new Error('the seed printed nothing')
  const { flow, users, instances } = seed
  const service = await startCoforms(['serve', ...flags], origin)
  const stage = await withBrowser({
    origin,
    databaseUrl,
    sql: (query) => queryDatabase(databaseUrl, query),
    cli,
    as: (person) => signIn(origin, person),
    stop: async () => {
      await service.stop()
      rmSync(directory, { recursive: true, force: true })
      drop()
    },
  })
  const person = (role: string, first = '') => {
    const found = users.find((user) => user.role === role && user.displayName.startsWith(first))
    if (found === undefined) throw new Error(`the seed has no ${role} ${first}`)
    return found
  }
  const cast: Story['cast'] = {
    starter: person('starter'),
    advisor: person('advisor'),
    ana: person('registrar', 'Ana'),
    lee: person('registrar', 'Lee'),
    reader: person('reader'),
  }
  return {
    ...stage,
    slug: flow.slug,
    cast,
    seeded: (step) => {
      const found = instances.find((instance) => instance.step === step)
      if (found === undefined) throw new Error(`the seed has no request at ${step}`)
      return found.id
    },
    request: async (at) => {
      const instanceId = randomUUID()
      const values = { summary: 'A second overload request', credits: 2 }
      const sam = await stage.as(cast.starter.id)
      await must(sam.act('instance.started@1', { flow: flow.slug, instanceId, values }))
      const { version } = await sam.get<InstanceView>(`/instances/${instanceId}`)
      await must(sam.act('instance.submitted@1', { instanceId, version, values }))
      if (at === 'advisor') return instanceId
      const okafor = await stage.as(cast.advisor.id)
      const view = await okafor.get<InstanceView>(`/instances/${instanceId}`)
      await must(okafor.act('step.claimed@1', { instanceId, expectedVersion: view.version }))
      await must(
        okafor.act('step.completed@1', {
          instanceId,
          version: view.version + 1,
          outcome: 'approve',
          values: {},
        })
      )
      return instanceId
    },
  }
}

/** The answer of an operation that must stand. */
export async function must<T extends { readonly status: number; readonly body: unknown }>(
  answer: Promise<T>
): Promise<T> {
  const given = await answer
  if (given.status !== 201) throw new Error(`${given.status}: ${JSON.stringify(given.body)}`)
  return given
}

/**
 * Keep what each person saw when a test failed, in the folder that
 * COFORMS_TEST_EVIDENCE names: a picture and the tree of roles and names.
 */
export async function evidence(seats: readonly (Omit<Seat, 'api'> | undefined)[]): Promise<void> {
  const folder = process.env.COFORMS_TEST_EVIDENCE
  if (folder === undefined || folder === '') return
  mkdirSync(folder, { recursive: true })
  const { currentTestName = 'test' } = expect.getState()
  const name = currentTestName.replace(/[^\w]+/g, '-').slice(0, 60)
  for (const [index, seat] of seats.entries()) {
    if (seat === undefined) continue
    const path = join(folder, `${name}-${index + 1}`)
    await seat.page.screenshot({ path: `${path}.png` }).catch(() => undefined)
    const tree = await seat.page
      .locator('body')
      .ariaSnapshot({ timeout: 2_000 })
      .catch((error: unknown) => String(error))
    writeFileSync(`${path}.txt`, [seat.page.url(), ...seat.faults, tree].join('\n'))
  }
}

/** The mode of the page's connection once it is up (RT-1). */
export async function connected(page: Page): Promise<string | null> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const mode = await account(page).mode()
    if (mode === 'live' || Date.now() > deadline) return mode
    await page.waitForTimeout(500)
  }
}
