import { randomUUID } from 'node:crypto'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FileValue } from '../engine/files.js'
import type { InstanceView } from '../interface/client/client.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'

// FM-3, VT-3, VT-4, VT-8, I8, ADR 0021: an answer, a note, a file or a comment
// that no step shows a person is in no read of the API, whichever way they ask.
// One request holds words that exist nowhere else, and every read is searched
// for them: the pages, the lists, the search, the CSV files, the PDF, the log,
// the notifications, the messages and the errors.

let demo: Demo
let people: Record<'monica' | 'diane' | 'james' | 'priya' | 'robert' | 'arjun' | 'eric', DemoPerson>
let id = ''
let number = ''

/** What each word is; the ones of the review are for the reviewer alone. */
const VERDICT = 'zebraverdict'
const PRICE = 918273
const EVIDENCE = 'quaggaevidence'
const NOTE = 'narwhalnote'
const ABOUT = 'pangolinabout'
const INSIDE = 'axolotlinside'
const PANEL = 'caracalpanel'
const REVIEW = [VERDICT, String(PRICE), EVIDENCE, NOTE, ABOUT]

const SLUG = 'hidden-answers'

const step = (key: string, more: object) => ({ key, ...more })
const field = (control: string, key: string) => ({ control, key, label: `Label of ${key}` })

async function done(answer: Promise<Response>): Promise<Record<string, unknown>> {
  const given = await answer
  const text = await given.text()
  if (!given.ok) throw new Error(`${given.status} ${text}`)
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>)
}

beforeAll(async () => {
  demo = await startDemo('hidden')
  const [monica, diane, james, priya, robert, eric] = await Promise.all(
    [
      'Monica Alvarez',
      'Diane Kaplan',
      'James Caldwell',
      'Priya Natarajan',
      'Robert Lindqvist',
      'Eric Halvorsen',
    ].map(demo.person)
  )
  const users =
    await eric.get<{ id: string; displayName: string; title?: string }[]>('/admin/users')
  const taken = new Set([monica, diane, james, priya, robert, eric].map((one) => one.id))
  const plain: string[] = []
  for (const user of users.filter((one) => !taken.has(one.id)).slice(-30)) {
    const session = await (await demo.person(user.displayName)).get<{ role: string }>('/session')
    if (session.role === 'Member') plain.push(user.displayName)
    if (plain.length > 0) break
  }
  const arjun = await demo.person(plain[0] ?? '')
  people = { monica, diane, james, priya, robert, arjun, eric }

  await done(eric.send('POST', '/flows', { slug: SLUG, title: 'Hidden answers' }))
  const draft = await eric.get<{ version: number }>(`/flows/${SLUG}/draft`)
  const review = [field('long-text', 'verdict'), field('money', 'price'), field('file', 'evidence')]
  const definition = {
    schemaVersion: 2,
    title: '{summary} {verdict} {price}',
    steps: [
      step('request', {
        targets: [{ starter: 'starter' }],
        fields: [field('text', 'summary'), field('file', 'attachment')],
      }),
      step('review', {
        targets: [{ user: diane.id }],
        fields: [field('text', 'summary'), ...review],
        editable: ['verdict', 'price', 'evidence'],
        outcomes: ['approve', 'reject', 'send_back'],
        commentReaders: 'deciders',
      }),
      step('panel', {
        targets: [{ user: james.id }, { user: priya.id }],
        completion: 'all',
        fields: [field('text', 'summary')],
        outcomes: ['approve', 'reject'],
      }),
      step('closing', {
        targets: [{ user: james.id }],
        fields: [field('text', 'summary')],
        outcomes: ['approve', 'reject'],
      }),
    ],
  }
  await done(eric.send('PUT', `/flows/${SLUG}/draft`, { version: draft.version, definition }))
  await done(eric.send('POST', `/flows/${SLUG}/publish`, { version: draft.version }))
  const all = ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back']
  for (const [who, resource, scopes] of [
    [monica, '', ['instance.start', 'flow.read']],
    [diane, '/step:review', all],
    [james, '/step:panel', all],
    [james, '/step:closing', all],
    [priya, '/step:panel', all],
    // The owner of the form routes its work and reads its history, and no answer.
    [robert, '', ['task.reassign', 'instance.timeline', 'flow.build']],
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

  id = randomUUID()
  await done(
    monica.post('instance.started@1', { flow: SLUG, instanceId: id, values: { summary: 'Plain' } })
  )
  const version = async (who: DemoPerson) =>
    (await who.get<InstanceView>(`/instances/${id}`)).version
  await done(
    monica.post('instance.submitted@1', {
      instanceId: id,
      version: await version(monica),
      values: { summary: 'Plain' },
    })
  )
  number = (await monica.get<{ number: string }>(`/instances/${id}`)).number
  await done(
    diane.post('step.claimed@1', { instanceId: id, expectedVersion: await version(diane) })
  )
  const file = (await done(
    upload(diane, id, 'evidence', `${EVIDENCE}.pdf`, '%PDF-1.4\nokapi')
  )) as unknown as FileValue
  const say = (who: DemoPerson, text: string, more: object = {}) =>
    done(who.post('comment.added@1', { instanceId: id, text, ...more }))
  await done(
    diane.post('step.completed@1', {
      instanceId: id,
      version: await version(diane),
      outcome: 'approve',
      comment: NOTE,
      values: { verdict: `${VERDICT} =cmd|x`, price: PRICE, evidence: file },
    })
  )
  await say(diane, ABOUT, { about: { field: 'verdict' } })
  await say(diane, INSIDE, { audience: 'deciders', mentions: [james.id] })
  await done(
    james.post('step.decided@1', {
      instanceId: id,
      version: await version(james),
      outcome: 'approve',
      comment: PANEL,
    })
  )
}, 180_000)

afterAll(() => demo?.stop())

function upload(who: DemoPerson, instance: string, key: string, name: string, content: string) {
  return who.upload(`/instances/${instance}/files/${key}?name=${encodeURIComponent(name)}`, content)
}

/** Every read that could name the request, for one person. */
const READS = (words: readonly string[]): readonly string[] => {
  const one = `/instances/${id}`
  return [
    one,
    `${one}/pdf`,
    `${one}/pdf?step=request`,
    `${one}/pdf?step=review`,
    `${one}/pdf?step=panel`,
    `${one}/timeline`,
    `${one}/timeline?includeChanges=1`,
    `${one}/comments`,
    `${one}/readers`,
    `${one}/mail`,
    `${one}/calls`,
    `${one}/files`,
    `${one}/files/evidence`,
    `/instances/${number}`,
    `/instances/${number}/files/evidence`,
    '/log',
    `/log?instance=${id}`,
    `/log?instance=${number}`,
    `/log?flow=${SLUG}`,
    '/state',
    '/timeline',
    `/timeline?flow=${SLUG}`,
    `/instances?flow=${SLUG}&fields=summary,verdict,price,evidence&sort=field:verdict`,
    `/instances/export.csv?flow=${SLUG}`,
    `/flows/${SLUG}/export.csv`,
    `/flows/${SLUG}/board`,
    `/flows/${SLUG}/performance`,
    '/inbox?tab=my',
    '/inbox?tab=available',
    '/inbox?tab=started',
    `/inbox/requests?tab=assigned&flow=${SLUG}&fields=verdict,price,evidence`,
    `/inbox/requests?tab=started&flow=${SLUG}&fields=verdict,price,evidence`,
    '/unroutable',
    '/notifications?limit=100',
    '/reports/overview',
    '/reports/overview.csv',
    '/admin/mail',
    `/admin/mail?request=${number}`,
    '/admin/audit?limit=200',
    `/admin/audit?target=${number}`,
    '/admin/audit.csv',
    `/admin/users/${people.james.id}/deactivation`,
    ...words.flatMap((word) => [`/search?q=${word}`, `/instances?q=${word}`]),
  ]
}

async function textOf(answer: Response): Promise<string> {
  const bytes = new Uint8Array(await answer.arrayBuffer())
  // The evidence is a PDF by its first bytes only.
  if (!answer.ok || !answer.url.includes('/pdf')) {
    return new TextDecoder().decode(bytes)
  }
  const document = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise
  const pages: string[] = []
  for (let page = 1; page <= document.numPages; page += 1) {
    const content = await (await document.getPage(page)).getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(''))
  }
  return pages.join('\n')
}

/** Which of the words each read gave away. The echo of a question is no answer. */
async function found(who: DemoPerson, words: readonly string[]): Promise<readonly string[]> {
  const leaks: string[] = []
  for (const path of READS(words)) {
    const answer = await who.read(path)
    expect(answer.status, path).toBeLessThan(500)
    const text = (await textOf(answer)).toLowerCase()
    const asked = /[?&]q=(\w+)/.exec(path)?.[1]
    for (const word of words) {
      const said = word === asked ? text.replace(`"q":"${word}"`, '') : text
      if (said.includes(word)) leaks.push(`${path}: ${word}`)
    }
    // A match says as much as the word: nothing is found by an answer that is hidden.
    if (asked !== undefined && text.includes(id)) leaks.push(`${path}: a match`)
  }
  return leaks
}

test('I8 ADR 0021 the starter reads no answer of a step that is not theirs, and no comment that a step keeps', async () => {
  expect(await found(people.monica, [...REVIEW, INSIDE])).toEqual([])
})

test('VT-3 ADR 0021 everybody on the request reads the comment of a decision', async () => {
  for (const who of [people.monica, people.priya, people.james]) {
    const places = await found(who, [PANEL])
    for (const way of [`/instances/${id}`, `/instances/${id}/pdf`, `/instances/${id}/timeline`]) {
      expect(places, way).toContain(`${way}: ${PANEL}`)
    }
  }
  const { commentReaders } = await people.priya.get<InstanceView>(`/instances/${id}`)
  expect(commentReaders).toBeUndefined()
})

test('I8 ADR 0021 a later approver reads no answer, file or note of the step before', async () => {
  expect(await found(people.james, REVIEW)).toEqual([])
  expect(await found(people.priya, REVIEW)).toEqual([])
})

test('I8 the owner of the form, a stranger and an administrator read no word of it', async () => {
  const words = [...REVIEW, INSIDE, PANEL]
  expect(await found(people.robert, words)).toEqual([])
  expect(await found(people.arjun, words)).toEqual([])
  // Who gives rights away reads that things happened, and not what they say.
  await done(
    people.eric.post('config.grant.changed@1', {
      change: 'added',
      principal: people.arjun.id,
      scopes: ['org.grants'],
      resource: 'org',
    })
  )
  expect(await found(people.arjun, words)).toEqual([])
})

test('I8 the reviewer finds all of it, so the test looks in the right places', async () => {
  const leaks = await found(people.diane, REVIEW)
  for (const word of REVIEW) {
    expect(leaks.filter((leak) => leak.endsWith(word)).length, word).toBeGreaterThan(0)
  }
})
