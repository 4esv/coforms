// DF-2, DF-6, I14: the versions of a form as the log of its configuration tells
// them: who published each and when, and how many requests were made with it.

import { type Event, readFlowPerformance, readLog } from '../../../../client/client.js'
import { type Query, useQuery } from '../../../lib/query.js'

export interface VersionRow {
  /** The number, or `draft`. */
  readonly point: string
  readonly number: number | undefined
  readonly live: boolean
  readonly at?: number
  readonly by?: string
  /** The requests submitted with it; undefined when this person may not read them. */
  readonly requests?: number
}

const PUBLISHED = 'config.definition.published@1'

/** The publications of a form in an extract of the log. */
export function publications(
  log: readonly Pick<Event, 'type' | 'at' | 'actor' | 'payload'>[],
  slug: string
): ReadonlyMap<number, { readonly at: number; readonly by?: string }> {
  const found = new Map<number, { at: number; by?: string }>()
  for (const event of log) {
    if (event.type !== PUBLISHED || event.payload.slug !== slug) continue
    const { version } = event.payload
    if (typeof version !== 'number') continue
    found.set(version, { at: event.at, ...(event.actor === undefined ? {} : { by: event.actor }) })
  }
  return found
}

/** Newest first, the draft on top while it holds changes. */
export function versionRows(
  newest: number | undefined,
  changes: number | undefined,
  published: ReturnType<typeof publications> | undefined,
  requests: ReadonlyMap<number, number> | undefined
): readonly VersionRow[] {
  const rows: VersionRow[] = []
  if (newest === undefined || (changes ?? 0) > 0) {
    rows.push({ point: 'draft', number: undefined, live: false })
  }
  for (let number = newest ?? 0; number >= 1; number -= 1) {
    const event = published?.get(number)
    const amount = requests === undefined ? undefined : (requests.get(number) ?? 0)
    rows.push({
      point: String(number),
      number,
      live: number === newest,
      ...(event === undefined ? {} : event),
      ...(amount === undefined ? {} : { requests: amount }),
    })
  }
  return rows
}

export function useVersions(
  slug: string,
  newest: number | undefined,
  changes: number | undefined
): {
  readonly rows: readonly VersionRow[]
  readonly log: Query<ReturnType<typeof publications>>
} {
  const log = useQuery(
    newest === undefined ? null : ['forms', slug, 'publications', newest],
    async () => publications(await readLog(undefined, undefined, undefined, slug), slug),
    { staleMs: 300_000 }
  )
  const used = useQuery(newest === undefined ? null : ['forms', slug, 'used', newest], async () => {
    const performance = await readFlowPerformance(slug, '2000-01-01')
    return new Map(performance.versions.map((entry) => [entry.version, entry.submissions]))
  })
  return { rows: versionRows(newest, changes, log.data, used.data), log }
}
