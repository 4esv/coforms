// Issue #318, AS-8, AC-1, I6, I8, ADR 0038: for whom somebody stands in at this
// moment, with the grants of each of those people. Every read and every write
// asks it again, so the right ends with the period.

import type { Pool } from 'pg'
import { type Absence, awayAt } from '../engine/absence.js'
import { publishedByHash } from '../engine/flow.js'
import { instanceOf } from '../engine/instances.js'
import type { Log } from '../engine/operation.js'
import { actsFor, type StandInRight, withStanding } from '../engine/standing.js'
import { dayName } from './days.js'
import { type InboxRow, type InboxTab, readInboxRows } from './db.js'
import { grantsFor, standInRights } from './intents.js'

/**
 * The rights of one stand-in now, or of every stand-in without one. `log` holds
 * at least the absences, the people who left and came back, the grants and the
 * teams.
 */
export async function rightsNow(
  pool: Pool,
  log: Log,
  at: number,
  standIn?: string
): Promise<readonly StandInRight[]> {
  const away = awayAt(log, at).filter(
    (absence) => standIn === undefined || absence.standIn === standIn
  )
  if (away.length === 0) return []
  const groups = await groupsOfPeople(
    pool,
    away.map(({ person }) => person)
  )
  return standInRights(away, (id) => grantsFor(log, { id, groups: groups.get(id) ?? [] }))
}

/** The groups that the profile of each person holds (ID-5). */
export async function groupsOfPeople(
  pool: Pool,
  people: readonly string[]
): Promise<ReadonlyMap<string, readonly string[]>> {
  const { rows } = await pool.query<{ id: string; groups: string[] | null }>(
    'select id, groups from principals where id = any($1::text[])',
    [people]
  )
  return new Map(rows.map((row) => [row.id, row.groups ?? []]))
}

/** Who is away and who stands in, for the people that a read names (AS-8). It holds no note. */
export type AwayNote = {
  /** The last day of the period, as `2026-07-14`, in the time zone of the installation. */
  readonly until: string
  readonly standIn: { readonly id: string; readonly displayName: string }
}

/** The absences of some people for one form, by person, for a read that names them. */
export function awayNotes(
  away: readonly Absence[],
  people: Iterable<string | undefined>,
  covers: (absence: Absence) => boolean,
  nameOf: (id: string) => string | undefined,
  timeZone: string
): Readonly<Record<string, AwayNote>> {
  const named = new Set(people)
  return Object.fromEntries(
    away
      .filter((absence) => named.has(absence.person) && covers(absence))
      .map(({ person, standIn, until }) => [
        person,
        {
          until: dayName(until - 1, timeZone),
          standIn: { id: standIn, displayName: nameOf(standIn) ?? standIn },
        },
      ])
  )
}

/** A task in the inbox of a stand-in, and whose it is (AS-8). */
export type StandInRow = InboxRow & { readonly standsFor: string }

/** The tasks that one tab of the inbox holds in the place of other people (VT-1, AS-8). */
export async function standInRows(
  pool: Pool,
  log: Log,
  tab: InboxTab,
  standIn: string,
  at: number
): Promise<readonly StandInRow[]> {
  if (tab === 'started') return []
  const rights = await rightsNow(pool, log, at, standIn)
  const rows = new Map<string, StandInRow>()
  for (const person of new Set(rights.map((right) => right.person))) {
    for (const row of await readInboxRows(pool, tab, person)) {
      const instance = instanceOf(log, row.instanceId)
      const definition = instance && publishedByHash(log, instance.definitionVersion)?.definition
      if (instance === undefined || definition === undefined) continue
      const standing = actsFor(withStanding(instance, instance.flow, definition, rights), standIn)
      if (standing?.person === person) rows.set(row.instanceId, { ...row, standsFor: person })
    }
  }
  return [...rows.values()]
}
