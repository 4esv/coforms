// The reads of the audit log. The log only grows, so the page keeps the rows it
// has, asks for older ones at their end, and says when newer ones came.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  type AuditEntry,
  type AuditKind,
  type AuditPage,
  exportAuditUrl,
  listGroups,
  readAudit,
  readTimeline,
} from '../../../client/client.js'
import { useForms } from '../../data/requests.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { useQuery } from '../../lib/query.js'
import { usePeople } from '../../lib/session.js'
import { foldClaims, type Names } from './words.js'

const PAGE = 100
const NO_CLAIMS: ReadonlyMap<number, AuditEntry> = new Map()

/** What the page shows, as its address holds it. */
export interface AuditFilter {
  readonly q: string
  readonly person: string
  readonly area: string
  readonly event: string
  readonly object: string
  /** The id of an agent: only what came in with its key (AG-2). */
  readonly agent: string
  /** `2026-11-01..2026-11-30`, or empty for any time. */
  readonly period: string
}

export const filterOf = (search: URLSearchParams): AuditFilter => ({
  q: search.get('q') ?? '',
  person: search.get('person') ?? '',
  area: search.get('area') ?? '',
  event: search.get('event') ?? '',
  object: search.get('object') ?? '',
  agent: search.get('agent') ?? '',
  period: search.get('period') ?? '',
})

const some = (text: string): string | undefined => (text === '' ? undefined : text)
const asked = (filter: AuditFilter) =>
  [
    some(filter.person),
    some(filter.event),
    some(filter.area) as AuditKind | undefined,
    some(filter.object),
    some(filter.q),
    some(filter.period.split('..')[0] ?? ''),
    some(filter.period.split('..')[1] ?? ''),
  ] as const

const read = (filter: AuditFilter, before?: number, limit = PAGE): Promise<AuditPage> =>
  readAudit(...asked(filter), before, limit, some(filter.agent))

/** The file with everything that the filters match, not only the rows that show. */
export const exportOf = (filter: AuditFilter): string =>
  exportAuditUrl(...asked(filter), undefined, some(filter.agent))

export interface Audit {
  readonly rows: readonly AuditEntry[] | undefined
  /** The claim that a decision made by itself, by the position of the decision. */
  readonly claims: ReadonlyMap<number, AuditEntry>
  readonly problem: Problem | undefined
  readonly fetching: boolean
  readonly reload: () => void
  readonly hasMore: boolean
  readonly loadingMore: boolean
  readonly moreProblem: Problem | undefined
  readonly more: () => void
  /** How many entries came since the first row was read; 50 means 50 or more. */
  readonly fresh: number
}

interface Older {
  readonly items: readonly AuditEntry[]
  readonly next: number | undefined
}

export function useAudit(filter: AuditFilter): Audit {
  const name = JSON.stringify(filter)
  const first = useQuery(['audit', 'first', name], () => read(filter), {
    staleMs: 600_000,
    keep: true,
  })
  const [older, setOlder] = useState<Older | undefined>(undefined)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreProblem, setMoreProblem] = useState<Problem | undefined>(undefined)
  const turn = useRef(name)
  // Another filter, or a fresh first page, begins another list.
  useEffect(() => {
    turn.current = `${name} ${first.at}`
    setOlder(undefined)
    setMoreProblem(undefined)
    setLoadingMore(false)
  }, [name, first.at])

  const next = older === undefined ? first.data?.nextBefore : older.next
  const more = useCallback(() => {
    if (next === undefined || loadingMore || first.previous) return
    const mine = turn.current
    setLoadingMore(true)
    setMoreProblem(undefined)
    read(filter, next).then(
      (page) => {
        if (mine !== turn.current) return
        setOlder((held) => ({
          items: [...(held?.items ?? []), ...page.items],
          next: page.nextBefore,
        }))
        setLoadingMore(false)
      },
      (error: unknown) => {
        if (mine !== turn.current) return
        setMoreProblem(problemOf(error))
        setLoadingMore(false)
      }
    )
  }, [next, loadingMore, filter, first.previous])

  const top = first.data?.items[0]?.seq ?? 0
  const newest = useQuery(
    first.data === undefined ? null : ['audit', 'newest', name],
    () => read(filter, undefined, 50),
    { pollMs: 30_000 }
  )
  const { rows, claims } = useMemo(
    () =>
      first.data === undefined
        ? { rows: undefined, claims: NO_CLAIMS }
        : foldClaims([...first.data.items, ...(older?.items ?? [])]),
    [first.data, older]
  )
  return {
    rows,
    claims,
    problem: first.problem,
    fetching: first.fetching && first.data !== undefined,
    reload: () => void first.reload(),
    hasMore: next !== undefined,
    loadingMore,
    moreProblem,
    more,
    fresh: first.previous ? 0 : (newest.data?.items ?? []).filter((row) => row.seq > top).length,
  }
}

/** The entry that the address opens: one of the rows, or read alone when a link names an old one. */
export function useEntry(
  seq: number | undefined,
  rows: readonly AuditEntry[] | undefined
): { readonly entry: AuditEntry | undefined; readonly missing: boolean } {
  const held = rows?.find((row) => row.seq === seq)
  const alone = useQuery(
    seq === undefined || held !== undefined || rows === undefined ? null : ['audit', 'entry', seq],
    async () =>
      (
        await readAudit(
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          (seq ?? 0) + 1,
          1
        )
      ).items.find((entry) => entry.seq === seq) ?? null
  )
  return {
    entry: held ?? alone.data ?? undefined,
    missing: held === undefined && alone.data === null,
  }
}

/** The names of people, groups and forms, for entries that hold only an id. */
export function useNames(): Names {
  const { people } = usePeople()
  const groups = useQuery(['groups'], listGroups, { staleMs: 300_000 })
  const forms = useForms()
  return useMemo(
    () =>
      Object.fromEntries([
        ...people.map((person) => [person.id, person.displayName]),
        ...(groups.data ?? []).map((group) => [group.id.replace(/^group:/, ''), group.name]),
        ...(forms.data ?? []).map((form) => [form.slug, form.title ?? form.slug]),
      ]),
    [people, groups.data, forms.data]
  )
}

/**
 * The form that each grant is for. The audit read says who got what; the change
 * feed of the same log says on which form.
 */
export function useGrantForms(
  rows: readonly AuditEntry[] | undefined
): ReadonlyMap<number, string> {
  const grants = (rows ?? []).filter((row) => row.type.startsWith('config.grant.'))
  const newest = grants[0]?.seq
  const oldest = grants.at(-1)?.seq
  const feed = useQuery(
    newest === undefined ? null : ['audit', 'grants', newest, oldest],
    async () => {
      const forms = new Map<number, string>()
      let before = (newest ?? 0) + 1
      for (let page = 0; page < 10; page += 1) {
        const entries = await readTimeline(
          undefined,
          'config.grant.changed@1',
          undefined,
          'desc',
          before,
          200
        )
        for (const entry of entries) if (entry.flow !== undefined) forms.set(entry.seq, entry.flow)
        const last = entries.at(-1)?.seq
        if (last === undefined || last <= (oldest ?? 0) || entries.length < 200) break
        before = last
      }
      return forms
    },
    { staleMs: 600_000, keep: true }
  )
  return feed.data ?? NONE
}
const NONE: ReadonlyMap<number, string> = new Map()
