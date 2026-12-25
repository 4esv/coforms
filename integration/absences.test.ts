import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { loadConfig } from '../server/config.js'
import { createPool, fireDueAbsences, rebuild } from '../server/db.js'
import { startWorker } from '../server/worker.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'

// Issue #318, S21, AS-8, AS-7, SE-2, SE-5, I2, I3, I4, I5, I8, ADR 0038: a person
// names a stand-in for a period, through the real server and PostgreSQL. Diane is
// away and Priya stands in. Every read and every write is an API request.

type Person = { readonly id: string; readonly displayName: string }
type Absence = {
  readonly id: string
  readonly person: Person
  readonly standIn: Person
  readonly from: string
  readonly until: string
  readonly state: string
  readonly note?: string
}
type Row = { readonly id: string; readonly standsFor?: Person; readonly allowedOutcomes: string[] }
type View = {
  readonly version: number
  readonly status: { readonly currentStep?: string; readonly holder?: string }
  readonly allowedOutcomes: readonly string[]
  readonly standsFor?: string
  readonly away?: Record<string, { readonly until: string; readonly standIn: Person }>
}
type Entry = { readonly type: string; readonly actor?: string; readonly standsFor?: string }

const DAY = 24 * 3_600_000
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)
const SLUG = 'away-test'

let demo: Demo
let monica: DemoPerson
let diane: DemoPerson
let priya: DemoPerson
let james: DemoPerson
let eric: DemoPerson

async function done<T = Record<string, unknown>>(answer: Promise<Response>, status?: number) {
  const given = await answer
  const text = await given.text()
  if (status === undefined ? !given.ok : given.status !== status) {
    throw new Error(`${given.status} ${text}`)
  }
  return (text === '' ? {} : JSON.parse(text)) as T
}

const view = (who: DemoPerson, id: string) => who.get<View>(`/instances/${id}`)
const inboxOf = async (who: DemoPerson): Promise<readonly Row[]> =>
  (await who.get<{ items: Row[] }>(`/inbox/requests?flow=${SLUG}`)).items

async function start(summary: string, by = monica): Promise<string> {
  const id = randomUUID()
  await done(by.post('instance.started@1', { flow: SLUG, instanceId: id, values: { summary } }))
  const { version } = await view(by, id)
  await done(by.post('instance.submitted@1', { instanceId: id, version, values: { summary } }))
  return id
}

async function claimAndApprove(who: DemoPerson, id: string): Promise<void> {
  const { version } = await view(who, id)
  await done(who.post('step.claimed@1', { instanceId: id, expectedVersion: version }), 201)
  const claimed = await view(who, id)
  await done(
    who.post('step.completed@1', {
      instanceId: id,
      version: claimed.version,
      outcome: 'approve',
      values: {},
      comment: 'Fine with me.',
    }),
    201
  )
}

beforeAll(async () => {
  demo = await startDemo('absences')
  ;[monica, diane, priya, james, eric] = (await Promise.all(
    ['Monica Alvarez', 'Diane Kaplan', 'Priya Natarajan', 'James Caldwell', 'Eric Halvorsen'].map(
      demo.person
    )
  )) as [DemoPerson, DemoPerson, DemoPerson, DemoPerson, DemoPerson]
  await done(eric.send('POST', '/flows', { slug: SLUG, title: 'Away test' }))
  const draft = await eric.get<{ version: number }>(`/flows/${SLUG}/draft`)
  const fields = [{ control: 'text', key: 'summary', label: 'Summary' }]
  const outcomes = ['approve', 'reject', 'send_back']
  const definition = {
    schemaVersion: 2,
    title: '{summary}',
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields },
      { key: 'review', targets: [{ user: diane.id }], fields, editable: [], outcomes },
      {
        key: 'panel',
        targets: [{ user: diane.id }, { user: james.id }],
        completion: 'all',
        fields,
        outcomes: ['approve', 'reject'],
      },
    ],
  }
  await done(eric.send('PUT', `/flows/${SLUG}/draft`, { version: draft.version, definition }))
  await done(eric.send('POST', `/flows/${SLUG}/publish`, { version: draft.version }))
  const all = outcomes.map((outcome) => `step.outcome:${outcome}`)
  for (const [who, resource, scopes] of [
    [monica, '', ['instance.start']],
    [priya, '', ['instance.start']],
    [diane, '/step:review', all],
    [diane, '/step:panel', all],
    [james, '/step:panel', all],
  ] as const) {
    await done(
      eric.post('config.grant.changed@1', {
        change: 'added',
        principal: who.id,
        scopes: [...scopes],
        resource: `flow:${SLUG}${resource}`,
      })
    )
  }
}, 120_000)

afterAll(() => demo?.stop())

test('S21 AS-8 I8 a stand-in has the tasks of the person for the period, and nothing before or after', async () => {
  const id = await start('Lab chairs')
  await priya.get(`/instances/${id}`, 403)
  expect(await inboxOf(priya)).toEqual([])

  const absence = await done<Absence>(
    diane.send('POST', '/me/absences', {
      standIn: priya.id,
      from: day(0),
      until: day(6),
      note: 'Call me about the lab.',
    }),
    201
  )
  expect(absence).toMatchObject({
    person: { id: diane.id, displayName: 'Diane Kaplan' },
    standIn: { id: priya.id, displayName: 'Priya Natarajan' },
    from: day(0),
    until: day(6),
    state: 'running',
  })
  // Two absences never share a day for one form.
  await done(
    diane.send('POST', '/me/absences', { standIn: james.id, from: day(3), until: day(9) }),
    409
  )

  const [row] = await inboxOf(priya)
  expect(row).toMatchObject({ id, standsFor: { id: diane.id, displayName: 'Diane Kaplan' } })
  expect(row?.allowedOutcomes).toEqual(['approve', 'reject', 'send_back'])
  const session = await priya.get<{ standsInFor: Absence[]; away: Absence[] }>('/session')
  expect(session.standsInFor.map(({ person }) => person.id)).toEqual([diane.id])
  expect(session.away).toEqual([])
  expect((await diane.get<{ away: Absence[] }>('/session')).away[0]?.standIn.id).toBe(priya.id)
  // Everybody who reads the request sees who is away and who stands in, and no note.
  const read = await monica.read(`/instances/${id}`)
  const seen = await read.text()
  expect(JSON.parse(seen).away[diane.id]).toEqual({
    until: day(6),
    standIn: { id: priya.id, displayName: 'Priya Natarajan' },
  })
  expect(seen).not.toContain('about the lab')
  // Nothing else of Diane's: no list of hers, no grant.
  await priya.get(`/instances?holder=${diane.id}`)
  await done(
    priya.post('config.grant.changed@1', {
      change: 'added',
      principal: priya.id,
      scopes: ['flow.read'],
      resource: `flow:${SLUG}`,
    }),
    403
  )

  await claimAndApprove(priya, id)
  const events = await eric.get<Entry[]>(`/instances/${id}/timeline`)
  const decision = events.find(({ type }) => type === 'step.completed@1')
  expect(decision).toMatchObject({ actor: priya.id, standsFor: diane.id })

  // Her decision in a group is Diane's, once.
  const panel = await view(priya, id)
  expect(panel.status.currentStep).toBe('panel')
  const decide = (who: DemoPerson, version: number) =>
    who.post('step.decided@1', { instanceId: id, version, outcome: 'approve' })
  await done(decide(priya, panel.version), 201)
  await done(decide(priya, (await view(priya, id)).version), 409)
  await done(decide(james, (await view(james, id)).version), 201)
  const ended = await view(monica, id)
  expect(ended.status.currentStep).toBeUndefined()

  const pdf = await monica.read(`/instances/${id}/pdf`)
  const text = await textOf(new Uint8Array(await pdf.arrayBuffer()))
  expect(text).toContain('Priya Natarajan for Diane Kaplan')
  const audit = await eric.read(`/admin/audit.csv`)
  expect(await audit.text()).toContain('stands_for')

  const open = await start('Second request')
  expect((await inboxOf(priya)).map((one) => one.id)).toEqual([open])
  // From the list too, where one press claims and approves (VT-13).
  const listed = await start('From the list')
  const bulk = await done<{ results: { ok: boolean }[] }>(
    priya.send('POST', '/bulk', {
      id: randomUUID(),
      requests: [listed],
      intent: { type: 'approve' },
    })
  )
  expect(bulk.results).toMatchObject([{ ok: true }])
  expect(
    (await eric.get<Entry[]>(`/instances/${listed}/timeline`))
      .filter(({ standsFor }) => standsFor !== undefined)
      .map(({ type, actor, standsFor }) => [type, actor, standsFor])
  ).toEqual([
    ['step.claimed@1', priya.id, diane.id],
    ['step.completed@1', priya.id, diane.id],
  ])
  const over = await done<Absence>(diane.send('DELETE', `/me/absences/${absence.id}`))
  expect(over.state).toBe('over')
  expect(await inboxOf(priya)).toEqual([])
  await priya.get(`/instances/${open}`, 403)
  await done(priya.post('step.claimed@1', { instanceId: open, expectedVersion: 1 }), 403)
  // What Priya decided stands, and she still reads that request.
  await view(priya, id)
  await claimAndApprove(diane, open)
})

test('S21 I8 an administrator sets it with a reason, and nobody else does', async () => {
  const draft = { person: diane.id, standIn: priya.id, from: day(20), until: day(25) }
  await done(james.send('POST', '/admin/absences', { ...draft, reason: 'Leave' }), 403)
  await james.get('/admin/absences', 403)
  await done(eric.send('POST', '/admin/absences', draft), 400)
  const set = await done<Absence>(
    eric.send('POST', '/admin/absences', { ...draft, reason: 'Parental leave' }),
    201
  )
  expect(set.state).toBe('planned')
  const held = await eric.get<{ absences: Absence[] }>(`/admin/absences?person=${diane.id}`)
  expect(held.absences.map(({ id }) => id)).toContain(set.id)
  await done(priya.send('PATCH', `/me/absences/${set.id}`, { until: day(30) }), 404)
  await done(eric.send('PATCH', `/admin/absences/${set.id}`, { until: day(30) }), 400)
  const moved = await done<Absence>(
    diane.send('PATCH', `/me/absences/${set.id}`, { until: day(30), note: 'Longer' })
  )
  expect(moved).toMatchObject({ until: day(30), note: 'Longer' })
  await done(diane.send('PATCH', `/me/absences/${set.id}`, { until: day(200) }), 400)
  await done(diane.send('DELETE', `/me/absences/${set.id}`))
  const own = await diane.get<{ absences: Absence[]; longestDays: number }>('/me/absences')
  expect(own.longestDays).toBe(90)
  expect(own.absences.every(({ state }) => state === 'over')).toBe(true)
})

test('S21 AS-8 two absences sent at once for the same days: one lands (I5)', async () => {
  const send = () =>
    james.send('POST', '/me/absences', { standIn: priya.id, from: day(40), until: day(45) })
  const answers = await Promise.all([send(), send(), send()])
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409])
})

test('S21 DX-3 the command line names a stand-in, shows for whom a task is, and ends it', async () => {
  const open = await start('From the command line')
  const as = (who: string, args: readonly string[]) => {
    const env = {
      ...process.env,
      COFORMS_CREDENTIALS: join(tmpdir(), `coforms-away-${process.pid}-${who.replace(' ', '')}`),
      COFORMS_SERVER: demo.origin,
    }
    const cli = join(import.meta.dirname, '..', 'cli', 'main.ts')
    const run = (rest: readonly string[]) =>
      spawnSync(process.execPath, ['--experimental-strip-types', cli, ...rest], {
        encoding: 'utf8',
        env,
      })
    expect(run(['login', '--as', who]).status).toBe(0)
    const done = run(args)
    rmSync(env.COFORMS_CREDENTIALS, { force: true })
    return { status: done.status, out: done.stdout, error: done.stderr }
  }
  const period = ['--from', day(0), '--until', day(1), '--form', SLUG]
  const set = as('Diane Kaplan', [
    'away',
    'set',
    ...period,
    '--stand-in',
    'priya natarajan',
    '--json',
  ])
  expect(set.status, set.out).toBe(0)
  expect(JSON.parse(set.out).absence).toMatchObject({ standIn: { id: priya.id }, flows: [SLUG] })
  expect(as('Diane Kaplan', ['away', 'show']).out).toMatch(
    /running {2}Diane Kaplan from \S+ to \S+ {2}Priya Natarajan stands in {2}away-test/
  )
  const list = as('Priya Natarajan', ['task', 'list', '--available'])
  expect(list.out).toContain(`${open}  ${SLUG}  review  unopened  for Diane Kaplan`)
  expect(as('Priya Natarajan', ['task', 'show', open]).out).toContain(
    'you stand in for Diane Kaplan'
  )
  const nobody = as('Diane Kaplan', ['away', 'set', ...period, '--stand-in', 'Nobody Here'])
  expect(nobody.error).toContain('nobody here is called Nobody Here')
  const shown = as('Eric Halvorsen', ['away', 'show', '--person', 'Diane Kaplan', '--json'])
  const states = (JSON.parse(shown.out).absences as Absence[]).map(({ state }) => state)
  expect(states.filter((state) => state === 'running')).toHaveLength(1)
  expect(as('Diane Kaplan', ['away', 'end']).out).toMatch(/^ended: /)
  expect(as('Priya Natarajan', ['task', 'list']).out).not.toContain(open)
  await claimAndApprove(diane, open)
})

test('S21 SE-5 SE-2 I3 I4 the two ends are jobs: one message each, and a rebuild repeats them', async () => {
  const pool = createPool(demo.databaseUrl)
  try {
    const messages = async (effect: string) =>
      (
        await pool.query<{ payload: Record<string, unknown> }>(
          'select payload from outbox where effect = $1 order by id',
          [effect]
        )
      ).rows.map(({ payload }) => payload)
    // What the first test left is over before a worker looked, so it only ends.
    await fireDueAbsences(pool, Date.now())
    const before = (await messages('send-absence-ended')).length
    const open = await start('Third request')
    const own = await start('Priya asks', priya)
    const { id } = await done<Absence>(
      diane.send('POST', '/me/absences', {
        standIn: priya.id,
        from: day(0),
        until: day(3),
        flows: [SLUG],
      })
    )
    await fireDueAbsences(pool, Date.now())
    expect(await fireDueAbsences(pool, Date.now())).toBe(0)
    // The demo organization has absences of its own.
    const [started, ...more] = (await messages('send-stand-in-started')).filter(
      ({ absence }) => absence === id
    )
    expect(more).toEqual([])
    expect(started).toMatchObject({ to: priya.id, person: diane.id })
    // Not her own request: its owner hears that nobody can act on it.
    expect(started?.tasks).toContainEqual({ request: open, step: 'review' })
    expect(JSON.stringify(started?.tasks)).not.toContain(own)
    const alerts = await messages('send-unroutable')
    expect(alerts.some((alert) => alert.instance === own && alert.standIn === priya.id)).toBe(true)
    await done(priya.post('step.claimed@1', { instanceId: own, expectedVersion: 1 }), 403)

    // A new task goes to both, and says for whom.
    const fresh = await start('Fourth request')
    const assigned = await pool.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox where effect = 'send-assignment' and instance_id = $1`,
      [fresh]
    )
    expect(
      assigned.rows.map(({ payload }) => [payload.to, payload.standIn ?? payload.standsFor])
    ).toEqual(
      expect.arrayContaining([
        [diane.id, priya.id],
        [priya.id, diane.id],
      ])
    )
    await claimAndApprove(priya, open)
    await fireDueAbsences(pool, Date.now() + 5 * DAY)
    const ended = await messages('send-absence-ended')
    expect(ended).toHaveLength(before + 1)
    const mine = ended.find((one) => one.absence === id)
    expect(mine).toMatchObject({ to: diane.id, standIn: priya.id })
    expect(mine?.decided).toEqual([{ request: open, step: 'review', outcome: 'approve' }])

    const rows = async () =>
      (await pool.query('select * from absences order by id')).rows as readonly unknown[]
    const live = await rows()
    await rebuild(pool)
    expect(await rows()).toEqual(live)
  } finally {
    await pool.end()
  }
})

test('S21 SE-2 the worker sends the messages of the absence, each to the right person', async () => {
  const mail = await catchMail()
  const worker = startWorker(
    loadConfig(
      new Map([
        ['--database-url', [demo.databaseUrl]],
        ['--public-url', [demo.origin]],
        ['--identity-provider', ['demo']],
        ['--directory-sync-seconds', ['0']],
        ['--smtp-url', [`smtp://127.0.0.1:${mail.port}`]],
      ]),
      {}
    )
  )
  try {
    await expect
      .poll(() => mail.subjects().filter((one) => one.startsWith('Your absence is over')).length, {
        timeout: 60_000,
      })
      .toBe(3)
    const all = mail.subjects().join('\n')
    expect(all).toMatch(/^You stand in for Diane Kaplan until /m)
    expect(all).toMatch(/^Approval needed for Diane Kaplan: REQ-\d+ Fourth request/m)
    expect(all).toMatch(/^Approval needed: REQ-\d+ Fourth request/m)
    expect(mail.texts().join('\n')).toMatch(/REQ-\d+: +Third request, Approved at Review/)
  } finally {
    await worker.stop()
    await mail.stop()
  }
})

/** A mail server that keeps what it gets, because this suite has no Mailpit. */
async function catchMail() {
  const messages: string[] = []
  const server = createServer((socket) => {
    let data: string | undefined
    let rest = ''
    socket.setEncoding('utf8')
    socket.write('220 ready\r\n')
    socket.on('data', (chunk: string) => {
      const lines = `${rest}${chunk}`.split('\r\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (data === undefined) {
          if (line === 'DATA') data = ''
          socket.write(
            line === 'DATA' ? '354 go on\r\n' : line === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n'
          )
        } else if (line === '.') {
          messages.push(data)
          data = undefined
          socket.write('250 kept\r\n')
        } else data += `${line}\n`
      }
    })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  // A long line goes on behind `=`, and a byte of UTF-8 is `=E2` (RFC 2045).
  const plain = (text: string) =>
    decodeURIComponent(
      text
        .replace(/=\n/g, '')
        .replace(/%/g, '%25')
        .replace(/=([0-9A-F]{2})/g, '%$1')
    )
  return {
    port: (server.address() as AddressInfo).port,
    texts: () => messages.map(plain),
    subjects: () =>
      messages.map((one) => /^Subject: (.*(?:\n .*)*)/m.exec(one)?.[1]?.replace(/\n /g, ' ') ?? ''),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

test('S21 ID-5 a stand-in who leaves leaves nobody in the place, and the person and the administrator hear it', async () => {
  const { id } = await done<Absence>(
    james.send('POST', '/me/absences', { standIn: priya.id, from: day(0), until: day(10) })
  )
  await done(eric.send('POST', `/admin/users/${priya.id}/deprovision`, {}))
  const { absences } = await james.get<{ absences: (Absence & { standInGone?: true })[] }>(
    '/me/absences'
  )
  expect(absences.find((one) => one.id === id)).toMatchObject({
    state: 'running',
    standInGone: true,
  })
  const pool = createPool(demo.databaseUrl)
  try {
    const { rows } = await pool.query<{ to: string }>(
      `select payload->>'to' as to from outbox
       where effect = 'send-stand-in-gone' and payload->>'absence' = $1`,
      [id]
    )
    expect(rows.map((row) => row.to).sort()).toEqual(
      expect.arrayContaining([james.id, eric.id].sort())
    )
  } finally {
    await pool.end()
  }
})

async function textOf(data: Uint8Array): Promise<string> {
  const pdf = await pdfjs.getDocument({ data }).promise
  const pages = await Promise.all(
    Array.from({ length: pdf.numPages }, async (_, index) => {
      const { items } = await (await pdf.getPage(index + 1)).getTextContent()
      return items.map((item) => ('str' in item ? item.str : '')).join(' ')
    })
  )
  return pages.join(' ').replace(/\s+/g, ' ')
}
