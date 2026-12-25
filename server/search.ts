// VT-10, I8, ID-6: `GET /api/v1/search`. It finds requests, forms and people in
// what the caller may read, and says nothing of the rest: an answer that was
// cut to its limit does not say how many more there are, and a caller who may
// not read the directory finds no people.
//
// The words come first, because they leave few candidates. Each candidate is
// then authorized by the engine, and only then does its subject for this reader
// decide whether it matches at all.

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import { authorize, type Grant } from '../engine/authorize.js'
import {
  fold,
  foldedHolds,
  foldedRank,
  holdsTerms,
  searchRank,
  searchTerms,
} from '../engine/search.js'
import type { Config } from './config.js'
import { clearedSeedIds, listFlowSummaries, type Principal, readLog } from './db.js'
import { listDirectoryUsers } from './directory.js'
import type { Door } from './door.js'
import type { DirectoryUser } from './keycloak.js'
import { type Reader, readerOf } from './reader.js'
import { type RequestEntry, type RequestIndex, readRequests } from './requests.js'
import { rightsNow } from './standing.js'

const KINDS = ['requests', 'forms', 'people'] as const
type Kind = (typeof KINDS)[number]

/** The most results of one kind. */
const MAX_RESULTS = 8
const MAX_TEXT = 200

export function mountSearch(app: Hono, door: Door): void {
  app.get('/api/v1/search', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const q = c.req.query('q') ?? ''
    if (q.length > MAX_TEXT) {
      return c.json({ error: `q has at most ${MAX_TEXT} characters` }, 400)
    }
    const named = (c.req.query('kinds') ?? '').split(',').filter((kind) => kind !== '')
    if (!named.every((kind) => KINDS.includes(kind as Kind))) {
      return c.json({ error: `kinds is a list of ${KINDS.join(', ')}` }, 400)
    }
    const limit = Number(c.req.query('limit') ?? MAX_RESULTS)
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RESULTS) {
      return c.json({ error: `limit is a whole number from 1 to ${MAX_RESULTS}` }, 400)
    }
    const kinds = new Set<Kind>(named.length === 0 ? KINDS : (named as Kind[]))
    return c.json(await search(door, entered.caller.principal, { q, kinds, limit }))
  })
}

type Asked = { readonly q: string; readonly kinds: ReadonlySet<Kind>; readonly limit: number }

async function search(door: Door, reader: Principal, asked: Asked) {
  const { pool, config } = door
  const terms = searchTerms(asked.q)
  if (terms.length === 0) return { q: asked.q, requests: [], forms: [], people: [] }
  const log = await readLog(pool)
  const own = readerOf(reader, log, await rightsNow(pool, log, Date.now(), reader.id))
  const { grants } = own
  const requests = await readRequests(pool)
  const wants = (kind: Kind) => asked.kinds.has(kind)
  return {
    q: asked.q,
    requests: wants('requests') ? findRequests(requests, own, terms, asked.limit) : [],
    forms: wants('forms') ? await findForms(door, grants, terms, asked.limit) : [],
    people:
      wants('people') && authorize(grants, 'org.grants', 'org')
        ? await findPeople(pool, config, requests, terms, asked.limit)
        : [],
  }
}

/** How many matches a search reads, the newest first, before it orders them. */
const MAX_FOUND = 100

/** The requests that hold every word in their number, their subject or the name of who made them. */
function findRequests(
  requests: RequestIndex,
  reader: Reader,
  terms: readonly string[],
  limit: number
) {
  const nameOf = (entry: RequestEntry) =>
    requests.nameOf(entry.starter ?? '') ?? entry.starter ?? ''
  const named = `REQ-${terms.join(' ').replace(/^req-/, '')}`
  // A first look at every word leaves few requests for the engine. It also sees
  // answers that this reader does not, so it decides neither what is found nor
  // its order: the number, the age and the reader's own subject do (I8).
  const candidates = [...requests.all()]
    .filter((entry) => foldedHolds(terms, requests.wordsOf(entry)))
    .sort(
      (a, b) => Number(b.number === named) - Number(a.number === named) || b.ordinal - a.ordinal
    )
  const matching: {
    readonly entry: RequestEntry
    readonly subject: string
    readonly rank: number
  }[] = []
  // The candidates get older, so nothing comes before enough that start with the words.
  let good = 0
  for (const entry of candidates) {
    if (good === limit || matching.length === MAX_FOUND) break
    if (!requests.mayRead(reader, entry.id)) continue
    const subject = requests.subjectFor(reader, entry.id)
    const words = fold(`${entry.number}\n${nameOf(entry)}\n${subject}`)
    if (!foldedHolds(terms, words)) continue
    const rank = foldedRank(terms, words)
    matching.push({ entry, subject, rank })
    if (rank <= 1) good += 1
  }
  const found = matching
    .sort((a, b) => a.rank - b.rank || b.entry.ordinal - a.entry.ordinal)
    .slice(0, limit)
  return found.map(({ entry, subject }) => ({
    id: entry.id,
    number: entry.number,
    subject,
    flowSlug: entry.flow,
    flowTitle: requests.titleOf(entry.flow),
    requester: { id: entry.starter ?? '', displayName: nameOf(entry) },
    state: entry.status,
    ...(entry.result === undefined ? {} : { result: entry.result }),
    ...(entry.currentStep === undefined ? {} : { currentStep: entry.currentStep }),
  }))
}

async function findForms(
  door: Door,
  grants: readonly Grant[],
  terms: readonly string[],
  limit: number
) {
  const [flows, cleared] = await Promise.all([
    listFlowSummaries(door.pool),
    clearedSeedIds(door.pool, 'flow'),
  ])
  return flows
    .filter(({ slug }) => !cleared.has(slug) && door.mayReadFlow(grants, slug))
    .map(({ slug, title = slug, publishedVersion }) => ({ slug, title, publishedVersion }))
    .filter(({ slug, title }) => holdsTerms(terms, [slug, title]))
    .sort(
      (a, b) =>
        searchRank(terms, a.slug, a.title) - searchRank(terms, b.slug, b.title) ||
        a.title.localeCompare(b.title)
    )
    .slice(0, limit)
    .map(({ slug, title, publishedVersion }) => ({
      slug,
      title,
      mayStart:
        publishedVersion !== undefined && authorize(grants, 'instance.start', `flow:${slug}`),
    }))
}

async function findPeople(
  pool: Pool,
  config: Config,
  requests: RequestIndex,
  terms: readonly string[],
  limit: number
) {
  const people = (await directoryPeople(pool, config)) ?? requests.people()
  return people
    .filter((person) => holdsTerms(terms, [person.displayName, person.email ?? '']))
    .sort(
      (a, b) =>
        searchRank(terms, a.email ?? '', a.displayName) -
          searchRank(terms, b.email ?? '', b.displayName) ||
        a.displayName.localeCompare(b.displayName)
    )
    .slice(0, limit)
    .map(({ id, displayName, email }) => ({
      id,
      displayName,
      ...(email === undefined || email === '' ? {} : { email }),
    }))
}

/** How old a list of the directory may be, and how long one search waits for a new one. */
const DIRECTORY_KEPT_MS = 60_000
const DIRECTORY_WAIT_MS = 30

type Listed = { readonly at: number; readonly people: readonly DirectoryUser[] }
const directories = new WeakMap<Pool, { listed?: Listed; asking?: Promise<Listed | undefined> }>()

/**
 * The people of the directory (ID-6). Keycloak answers in its own time, so a
 * search waits a moment for it and otherwise uses the list that it has, or the
 * profiles of the people who have signed in.
 */
async function directoryPeople(
  pool: Pool,
  config: Config
): Promise<readonly DirectoryUser[] | undefined> {
  const held = directories.get(pool) ?? {}
  directories.set(pool, held)
  if (held.listed === undefined || held.listed.at + DIRECTORY_KEPT_MS < Date.now()) {
    held.asking ??= listDirectoryUsers(config)
      .then((people) => {
        held.listed = { at: Date.now(), people }
        return held.listed
      })
      .catch(() => undefined)
      .finally(() => {
        held.asking = undefined
      })
    let timer: ReturnType<typeof setTimeout> | undefined
    const patience = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, DIRECTORY_WAIT_MS)
    })
    await Promise.race([held.asking, patience])
    clearTimeout(timer)
  }
  return held.listed?.people
}
