// Issue #318, S21, AS-8, I8, I12, I14, ADR 0038: the absences over HTTP. A person
// reads and changes their own under `/me`, and an administrator those of
// everybody under `/admin`. Each change is the intent `config.absence.changed@1`
// on the path of every other intent, so the engine judges it (A9).

import type { Context, Hono } from 'hono'
import type { Pool } from 'pg'
import {
  ABSENCE_CHANGE_TYPE,
  type Absence,
  absencesOf,
  managesAbsences,
  runs,
} from '../engine/absence.js'
import { deprovisionedOf } from '../engine/membership.js'
import type { Log } from '../engine/operation.js'
import { holdsTerms, searchRank, searchTerms } from '../engine/search.js'
import type { Config } from './config.js'
import { dayOf } from './days.js'
import { listPrincipals, type Principal, readDisplayNames, readLog } from './db.js'
import type { Door } from './door.js'
import { newOperationId } from './ids.js'
import { grantsFor } from './intents.js'

type Side = 'me' | 'admin'

/** What a client may say about an absence. The engine and the intent check each value. */
const FIELDS = ['standIn', 'from', 'until', 'flows', 'note', 'reason'] as const

/** How many people one search for a stand-in answers. */
const MOST_PEOPLE = 10

export function mountAbsences(app: Hono, door: Door): void {
  const { pool, config } = door

  app.get('/api/v1/me/absences', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { id } = entered.caller.principal
    const log = await readLog(pool)
    const all = absencesOf(log)
    return c.json({
      ...periodOf(config),
      absences: await shown(
        log,
        all.filter((absence) => absence.person === id)
      ),
      // A stand-in reads the ones that run or will, and not the ones that are over.
      standsInFor: await shown(
        log,
        all.filter((absence) => absence.standIn === id && absence.until > Date.now())
      ),
    })
  })

  app.get('/api/v1/admin/absences', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const log = await readLog(pool)
    if (!managesAbsences(grantsFor(log, entered.caller.principal))) {
      return c.json({ error: 'the absences of everybody require org.grants on org' }, 403)
    }
    const person = c.req.query('person')?.trim()
    const wanted = absencesOf(log).filter((one) => !person || one.person === person)
    return c.json({ ...periodOf(config), absences: await shown(log, wanted) })
  })

  // A person who may not read the directory still has to find a colleague by name.
  // It answers names alone, and only the people who have an account here.
  app.get('/api/v1/me/absences/people', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const { id } = entered.caller.principal
    const q = (c.req.query('q') ?? '').trim()
    const terms = searchTerms(q)
    if (q.length < 2 || terms.length === 0) return c.json([])
    const gone = deprovisionedOf(await readLog(pool))
    const found = (await listPrincipals(pool)).filter(
      (person) =>
        person.id !== id &&
        person.displayName !== '' &&
        !gone.has(person.id) &&
        (person.id === q || holdsTerms(terms, [person.displayName]))
    )
    const ranked = found.sort(
      (a, b) =>
        searchRank(terms, a.id, a.displayName) - searchRank(terms, b.id, b.displayName) ||
        a.displayName.localeCompare(b.displayName)
    )
    return c.json(
      ranked.slice(0, MOST_PEOPLE).map((person) => ({
        id: person.id,
        displayName: person.displayName,
      }))
    )
  })

  for (const side of ['me', 'admin'] as const) {
    const path = `/api/v1/${side}/absences` as const
    app.post(path, (c) => change(c, side, 'set'))
    app.patch(`${path}/:id`, (c) => change(c, side, 'changed', c.req.param('id')))
    app.delete(`${path}/:id`, (c) => change(c, side, 'ended', c.req.param('id')))
  }

  async function change(
    c: Context,
    side: Side,
    kind: 'set' | 'changed' | 'ended',
    absence?: string
  ): Promise<Response> {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const body = (await door.body(c)) ?? {}
    const log = await readLog(pool)
    const refusal = refusedOn(side, principal, body, log, absence)
    if (refusal !== undefined) return c.json({ error: refusal.error }, refusal.status)
    // A client that may send the same change again names the operation (I1).
    const id = typeof body.id === 'string' && body.id !== '' ? body.id : newOperationId()
    const said = kind === 'ended' ? (['reason'] as const) : FIELDS
    const payload = {
      change: kind,
      ...(absence === undefined ? {} : { absence }),
      ...(kind === 'set' ? { person: side === 'me' ? principal.id : body.person } : {}),
      ...Object.fromEntries(said.flatMap((key) => (key in body ? [[key, body[key]]] : []))),
    }
    const answer = await door.apply(c, principal, {
      id,
      type: ABSENCE_CHANGE_TYPE,
      at: Date.now(),
      payload,
    })
    if (!answer.ok) return answer
    const after = await readLog(pool)
    const changed = absencesOf(after).filter((one) => one.id === (absence ?? id))
    return c.json((await shown(after, changed))[0], kind === 'set' ? 201 : 200)
  }

  const shown = (log: Log, absences: readonly Absence[]) =>
    describeAbsences(pool, config, log, absences)
}

/** Why this address is not the one for the change, before the engine judges it. */
function refusedOn(
  side: Side,
  principal: Principal,
  body: Record<string, unknown>,
  log: Log,
  absence: string | undefined
): { readonly status: 400 | 403 | 404; readonly error: string } | undefined {
  if (side === 'admin') {
    if (!managesAbsences(grantsFor(log, principal))) {
      return { status: 403, error: 'the absence of another person requires org.grants on org' }
    }
    if (absence === undefined && (typeof body.person !== 'string' || body.person === '')) {
      return { status: 400, error: 'name the person who is away' }
    }
    return undefined
  }
  const held = absencesOf(log).find((one) => one.id === absence)
  return absence !== undefined && held?.person !== principal.id
    ? { status: 404, error: `there is no absence ${absence}` }
    : undefined
}

/** What a form for an absence needs to know: the zone of its days, and how long one may be. */
function periodOf(config: Config) {
  return { timeZone: config.timeZone, longestDays: config.absence.longestDays }
}

const DAY_MS = 24 * 3_600_000

/** A day of the installation as `2026-07-14`. */
export function dayName(at: number, zone: string): string {
  return new Date(dayOf(at, zone) * DAY_MS).toISOString().slice(0, 10)
}

/** The absences as a client reads them, the newest period first. */
export async function describeAbsences(
  pool: Pool,
  config: Config,
  log: Log,
  absences: readonly Absence[]
) {
  const names = await readDisplayNames(pool, [
    ...new Set(absences.flatMap(({ person, standIn, setBy }) => [person, standIn, setBy])),
  ])
  const gone = deprovisionedOf(log)
  const now = Date.now()
  const person = (id: string) => ({ id, displayName: names.get(id) ?? id })
  return [...absences].reverse().map((absence) => {
    const { id, from, until, flows, note, endedAt } = absence
    const never = until <= from
    return {
      id,
      person: person(absence.person),
      standIn: person(absence.standIn),
      from: dayName(from, config.timeZone),
      // The last day that belongs to the period.
      until: dayName(never ? from : until - 1, config.timeZone),
      startsAt: from,
      endsAt: until,
      flows,
      ...(note === undefined ? {} : { note }),
      setBy: person(absence.setBy),
      state: never || until <= now ? 'over' : runs(absence, now) ? 'running' : 'planned',
      ...(endedAt === undefined ? {} : { endedAt }),
      // The directory does not hold the stand-in any more, so nobody stands in (ID-5).
      ...(gone.has(absence.standIn) ? { standInGone: true } : {}),
    }
  })
}
