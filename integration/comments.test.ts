import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Conversation, InstanceReader, Submission } from '../interface/client/client.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// VT-8, I2, I5, I8, A4, ADR 0019: the conversation over the real server, the
// real database and the demo directory. No browser: a story of three people
// through the public API, the event stream of each, and the CLI.

const REPO = join(import.meta.dirname, '..')
const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'comments')
const directory = mkdtempSync(join(tmpdir(), 'coforms-comments-'))
let origin = ''
let service: CoformsProcess | undefined
let flags: readonly string[] = []

function coforms(args: readonly string[]) {
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    {
      cwd: REPO,
      encoding: 'utf8',
      env: {
        ...process.env,
        COFORMS_CREDENTIALS: join(directory, 'credentials.json'),
        COFORMS_SERVER: origin,
      },
    }
  )
}

function dropDatabase(): void {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

/** One person with a session, and what they do. */
class Visitor {
  readonly id: string
  readonly name: string
  readonly #cookie: string
  readonly #csrf: string

  private constructor(id: string, name: string, cookie: string, csrf: string) {
    this.id = id
    this.name = name
    this.#cookie = cookie
    this.#csrf = csrf
  }

  static async as(name: string): Promise<Visitor> {
    const chosen = await fetch(`${origin}/api/v1/auth/demo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ principal: name }),
    })
    expect(chosen.status, name).toBe(200)
    const cookie = chosen.headers
      .getSetCookie()
      .map((each) => each.split(';')[0])
      .join('; ')
    const session = await (await fetch(`${origin}/api/v1/session`, { headers: { cookie } })).json()
    return new Visitor(session.principal.id, name, cookie, session.csrfToken)
  }

  async get<T>(path: string): Promise<{ readonly status: number; readonly body: T }> {
    const response = await fetch(`${origin}${path}`, { headers: { cookie: this.#cookie } })
    return { status: response.status, body: (await response.json()) as T }
  }

  raw(path: string): Promise<Response> {
    return fetch(`${origin}${path}`, { headers: { cookie: this.#cookie } })
  }

  async send(path: string, method: string, body: unknown) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: {
        cookie: this.#cookie,
        origin,
        'content-type': 'application/json',
        'x-csrf-token': this.#csrf,
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() }
  }

  post(type: string, payload: Record<string, unknown>, id: string = randomUUID()) {
    return this.send('/api/v1/operations', 'POST', { id, type, at: Date.now(), payload })
  }

  async conversation(instance: string): Promise<Conversation> {
    return (await this.get<Conversation>(`/api/v1/instances/${instance}/comments`)).body
  }

  /** The event types the stream of one submission tells this person, until `stop`. */
  async listen(instance: string): Promise<{ readonly types: () => string; stop: () => void }> {
    const controller = new AbortController()
    const response = await fetch(`${origin}/api/v1/realtime/events?instance=${instance}`, {
      headers: { cookie: this.#cookie },
      signal: controller.signal,
    })
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    const read = async (): Promise<void> => {
      for (;;) {
        const part = await reader?.read()
        if (part === undefined || part.done) return
        text += part.value
      }
    }
    void read().catch(() => undefined)
    return { types: () => text, stop: () => controller.abort() }
  }
}

beforeAll(async () => {
  dropDatabase()
  origin = `http://127.0.0.1:${await freePort()}`
  flags = [
    '--config',
    join(directory, 'coforms.toml'),
    '--public-url',
    origin,
    '--database-url',
    databaseUrl,
    '--identity-provider',
    'demo',
    '--keycloak-url',
    'http://127.0.0.1:1',
  ]
  const init = coforms(['init', '--no-serve', '--admin-email', 'admin@demo.local', ...flags])
  expect(init.status, init.stderr).toBe(0)
  const seed = coforms(['seed', 'demo', '--profile', 'organization', ...flags])
  expect(seed.status, seed.stderr).toBe(0)
  service = await startCoforms(['serve', ...flags], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  rmSync(directory, { recursive: true, force: true })
  dropDatabase()
})

/** What a stream has said by the time a condition holds. */
async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`never happened: ${what}`)
}

/** Post one comment that must land, and answer its id and position. */
async function say(who: Visitor, payload: Record<string, unknown>) {
  const { status, body } = await who.post('comment.added@1', payload)
  expect(status, JSON.stringify(body)).toBe(201)
  return body as { readonly operationId: string; readonly seq: number }
}

test('VT-8 three people talk on a submission, and only the right ones hear a private word', async () => {
  // Robert owns the form and reads every trip; some wait for a manager. The manager
  // takes it at the end, so it is one that nobody holds: which ones are held changes
  // with the day that the demo is seeded.
  const owner = await Visitor.as('Robert Lindqvist')
  const list = await owner.get<{ items: Submission[] }>(
    '/api/v1/instances?flow=travel-authorization&step=manager_approval'
  )
  const trip = list.body.items.find(
    (item) => item.holder === undefined && item.assignees.some((person) => person.id !== owner.id)
  )
  const decider = trip?.assignees.find((person) => person.id !== owner.id)
  if (trip === undefined || decider === undefined) throw new Error('no trip waits for a manager')
  const starter = await Visitor.as(trip.starter.displayName)
  const manager = await Visitor.as(decider.displayName)
  const { id: instanceId } = trip
  const version = async () =>
    (await manager.get<{ version: number }>(`/api/v1/instances/${instanceId}`)).body.version
  const before = await version()
  const old = (await starter.conversation(instanceId)).comments.length

  // The people a comment may name are the people who may read it.
  const readers = (await starter.get<InstanceReader[]>(`/api/v1/instances/${instanceId}/readers`))
    .body
  expect(readers.map((person) => person.id)).toEqual(expect.arrayContaining([manager.id, owner.id]))
  expect(readers.map((person) => person.id)).not.toContain(starter.id)
  const stranger = await Visitor.as(
    ['Gary Petersen', 'Peter Kowalczyk', 'Joel Abernathy', 'Alicia Moreno'].find(
      (name) => name !== starter.name && !readers.some((person) => person.displayName === name)
    ) ?? ''
  )
  expect((await stranger.get(`/api/v1/instances/${instanceId}/comments`)).status).toBe(403)
  expect((await stranger.get(`/api/v1/instances/${instanceId}/readers`)).status).toBe(403)
  expect((await stranger.post('comment.added@1', { instanceId, text: 'Hi' })).status).toBe(403)
  const refused = await starter.post('comment.added@1', {
    instanceId,
    text: `@${stranger.name} can you help?`,
    mentions: [stranger.id],
  })
  expect(refused).toMatchObject({
    status: 400,
    body: { error: expect.stringContaining('may not read this submission') },
  })

  const heard = { starter: await starter.listen(instanceId), owner: await owner.listen(instanceId) }
  const question = await say(starter, {
    instanceId,
    text: `@${manager.name} is the later train fine?`,
    mentions: [manager.id],
    about: { step: 'manager_approval' },
  })
  const aside = await say(manager, {
    instanceId,
    text: `@${owner.name} did we agree a limit for this one?`,
    audience: 'deciders',
    mentions: [owner.id],
  })
  await say(manager, { instanceId, text: 'Yes, take it.', replyTo: question.operationId })

  // Each person reads their part, in order, with names.
  const seen = await starter.conversation(instanceId)
  expect(seen.restrict).toBe(false)
  expect(seen.comments.slice(old).map((comment) => comment.text)).toEqual([
    `@${manager.name} is the later train fine?`,
    'Yes, take it.',
  ])
  expect(seen.names[manager.id]).toBe(manager.name)
  expect((await owner.conversation(instanceId)).comments.at(-2)).toMatchObject({
    id: aside.operationId,
    audience: 'deciders',
  })

  // No other read tells the starter: the log, the timeline, the messages and the stream (I8).
  for (const path of [
    `/api/v1/log?instance=${instanceId}`,
    `/api/v1/instances/${instanceId}/timeline`,
    `/api/v1/instances/${instanceId}/mail`,
  ]) {
    expect(JSON.stringify((await owner.get(path)).body), path).toContain(
      path.endsWith('mail') ? owner.id : 'agree a limit'
    )
    const own = JSON.stringify((await starter.get(path)).body)
    expect(own, path).not.toContain('agree a limit')
    if (path.endsWith('mail')) {
      expect(own.split('send-mention').length - 1, 'only the mail to the manager').toBe(
        JSON.stringify((await owner.get(path)).body).split('send-mention').length - 2
      )
    }
  }
  await until(() => heard.owner.types().split('comment.added@1').length === 4, 'the owner hears 3')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(heard.starter.types().split('comment.added@1')).toHaveLength(3)
  heard.starter.stop()
  heard.owner.stop()

  // One email for each mention, committed with its comment (I2, I3), and none twice (I1).
  const again = { instanceId, text: 'Thanks, Leila.' }
  const id = randomUUID()
  const first = await starter.post('comment.added@1', again, id)
  expect((await starter.post('comment.added@1', again, id)).body).toEqual(first.body)
  const sent = queryDatabase(
    databaseUrl,
    `select payload->>'to' from outbox where effect = 'send-mention'
       and seq in (${question.seq}, ${aside.seq}) order by seq`
  )
  expect(sent).toEqual([manager.id, owner.id])

  // The author corrects it, and nobody else may (A2, I4).
  const correction = { instanceId, corrects: first.body.operationId, text: 'Thanks!' }
  expect((await owner.post('comment.corrected@1', correction)).status).toBe(403)
  expect((await starter.post('comment.corrected@1', correction)).status).toBe(201)
  expect((await manager.conversation(instanceId)).comments.at(-1)).toMatchObject({
    text: 'Thanks!',
    original: 'Thanks, Leila.',
  })

  // Nothing of it moved the version, so a claim from the old view lands (I5).
  expect(await version()).toBe(before)
  const claimed = await manager.post('step.claimed@1', { instanceId, expectedVersion: before })
  expect(claimed.status, JSON.stringify(claimed.body)).toBe(201)

  // What is new stands in the list and in the inbox until the reader has seen it (A4).
  const row = async (who: Visitor) =>
    (await who.get<{ items: Submission[] }>(`/api/v1/instances?q=${instanceId}`)).body.items[0]
  const count = async (who: Visitor) => (await row(who))?.newComments
  // The row counts the comments that the request itself shows the reader, private ones too or not.
  for (const who of [manager, starter]) {
    expect((await row(who))?.comments).toBe((await who.conversation(instanceId)).comments.length)
  }
  const inbox = async (who: Visitor) =>
    (
      await who.get<{ instanceId: string; newComments?: number }[]>('/api/v1/inbox?tab=my')
    ).body.find((item) => item.instanceId === instanceId)?.newComments
  const unseen = (await manager.conversation(instanceId)).unseen
  expect(unseen).toBe(1)
  expect(await count(manager)).toBe(1)
  expect(await inbox(manager)).toBe(1)
  const last = (await manager.conversation(instanceId)).comments.at(-1)?.seq ?? 0
  const path = `/api/v1/instances/${instanceId}/comments/seen`
  expect((await manager.send(path, 'PUT', { seq: last })).status).toBe(200)
  expect((await manager.send(path, 'PUT', { seq: 0 })).status).toBe(200)
  expect(await count(manager), 'a mark never moves back').toBeUndefined()
  expect(await inbox(manager)).toBeUndefined()
  expect((await stranger.send(path, 'PUT', { seq: 1 })).status).toBe(403)

  // The printed form still renders (OU-1); tools/comments.test.ts reads its words.
  const pdf = await owner.raw(`/api/v1/instances/${instanceId}/pdf`)
  expect(pdf.status).toBe(200)

  // The CLI says it too, and reads it back.
  const signedIn = coforms(['login', '--server', origin, '--as', owner.name])
  expect(signedIn.status, signedIn.stderr).toBe(0)
  const written = coforms([
    'instance',
    'comment',
    instanceId,
    `@${manager.name} the limit is 300.`,
    '--about',
    'step:manager_approval',
    '--private',
  ])
  expect(written.stdout + written.stderr).toContain(`${manager.name} gets an email`)
  const printed = coforms(['instance', 'comments', instanceId])
  expect(printed.stdout).toContain('only the people who decide')
  expect(printed.stdout).toContain('the limit is 300.')

  // A rebuild gives the same conversation and keeps the marks (I4).
  const kept = await owner.conversation(instanceId)
  const rebuilt = coforms(['admin', 'rebuild', ...flags])
  expect(rebuilt.status, rebuilt.stderr).toBe(0)
  expect(await owner.conversation(instanceId)).toEqual(kept)
}, 120_000)

test('VT-8 I8 an administrator does not read what the others said about their own submission', async () => {
  const admin = await Visitor.as('Eric Halvorsen')
  const list = await admin.get<{ items: Submission[] }>('/api/v1/instances?starter=me')
  const own = list.body.items.find(
    (item) => item.state === 'waiting' || item.state === 'in-progress'
  )
  if (own === undefined) throw new Error('Eric has nothing under way')
  const person = own.holder ?? own.assignees[0]
  const decider = await Visitor.as(person.displayName)
  await say(decider, {
    instanceId: own.id,
    text: 'Between us: is this hers?',
    audience: 'deciders',
  })
  await say(decider, { instanceId: own.id, text: 'I look at it today.' })
  for (const path of [
    '/api/v1/state',
    '/api/v1/log',
    '/api/v1/timeline',
    '/api/v1/timeline?type=comment.added@1',
    `/api/v1/instances/${own.id}/timeline`,
    `/api/v1/instances/${own.id}/comments`,
  ]) {
    const { status, body } = await admin.get(path)
    expect(status, path).toBe(200)
    expect(JSON.stringify(body), path).toContain('I look at it today.')
    expect(JSON.stringify(body), path).not.toContain('Between us')
  }
})
