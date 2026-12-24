// The inbox: what waits on the reader, by what they can do with it. The server
// names the tasks (GET /inbox) and the requests behind them (GET /instances);
// this joins the two, puts each request under one tab and groups a tab by due.

import { listInstances, readInbox, type Submission } from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { useSession } from '../lib/session.js'
import { STATUS, statusOf } from '../lib/words.js'

export const INBOX_TABS = [
  { key: 'assigned', label: 'Assigned to me' },
  { key: 'available', label: 'Available to claim' },
  { key: 'returned', label: 'Returned to me' },
  { key: 'others', label: 'Waiting on others' },
] as const
export type InboxTab = (typeof INBOX_TABS)[number]['key']

export interface InboxRow extends Submission {
  readonly tab: InboxTab
}

export type InboxRows = Readonly<Record<InboxTab, readonly InboxRow[]>>

/**
 * Put each request under the one tab that says what the reader does with it.
 * `my` holds the tasks that they took or must decide with others, `free` the
 * ones that nobody took. A task that names nobody else is theirs already, so it
 * does not ask to be claimed first.
 */
export function sortInbox(
  me: string,
  waiting: readonly Submission[],
  started: readonly Submission[],
  my: ReadonlySet<string>,
  free: ReadonlySet<string>,
  drafts: readonly Submission[] = []
): InboxRows {
  const rows: Record<InboxTab, InboxRow[]> = {
    assigned: [],
    available: [],
    returned: [],
    others: [],
  }
  const mine = new Set<string>()
  for (const row of waiting) {
    // Listed, but this reader has decided already (AS-7).
    if (!my.has(row.id) && !free.has(row.id)) continue
    mine.add(row.id)
    const tab: InboxTab =
      row.starter.id === me && statusOf(row).key === STATUS.returned.key
        ? 'returned'
        : my.has(row.id) || row.assigneeCount <= 1
          ? 'assigned'
          : 'available'
    rows[tab].push({ ...row, tab })
  }
  // One that came back to its first step is a draft again, and only this reader can go on.
  for (const row of drafts) if (row.revisions > 0) rows.returned.push({ ...row, tab: 'returned' })
  for (const row of started) if (!mine.has(row.id)) rows.others.push({ ...row, tab: 'others' })
  return rows
}

/** More open work than one person decides in a day; the page says when there is more. */
export const INBOX_LIMIT = 200

export interface Inbox {
  readonly rows: InboxRows
  /** Some tab holds more than the page read. */
  readonly more: boolean
}

export function useInbox(): Query<Inbox> {
  const { me } = useSession()
  return useQuery(
    ['inbox', 'rows'],
    async () => {
      const list = (who: 'assignee' | 'starter', state = 'waiting') =>
        listInstances(
          undefined,
          undefined,
          state,
          undefined,
          who === 'starter' ? 'me' : undefined,
          undefined,
          'due',
          INBOX_LIMIT,
          undefined,
          'asc',
          who === 'assignee' ? 'me' : undefined
        )
      const [my, free, waiting, started, drafts] = await Promise.all([
        readInbox('my'),
        readInbox('available'),
        list('assignee'),
        list('starter'),
        list('starter', 'draft'),
      ])
      const ids = (items: readonly { readonly instanceId: string }[]) =>
        new Set(items.map((item) => item.instanceId))
      return {
        rows: sortInbox(me.id, waiting.items, started.items, ids(my), ids(free), drafts.items),
        more: waiting.nextCursor !== undefined || started.nextCursor !== undefined,
      }
    },
    { pollMs: 30_000 }
  )
}

/** What only this reader can move: the count of the navigation. */
export function useInboxCount():
  | { readonly total: number; readonly assigned: number; readonly returned: number }
  | undefined {
  const { data } = useInbox()
  if (data === undefined) return undefined
  const assigned = data.rows.assigned.length
  const returned = data.rows.returned.length
  return { total: assigned + returned, assigned, returned }
}

/* ---- Groups by due ------------------------------------------------------- */

export type DueGroup = 'overdue' | 'today' | 'week' | 'later' | 'none'
export const DUE_GROUPS: readonly { readonly key: DueGroup; readonly label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No due date' },
]

/** The group of a due time. The week ends with Sunday, as a working week does. */
export function dueGroupOf(dueAt: number | undefined, now: number): DueGroup {
  if (dueAt === undefined) return 'none'
  if (dueAt < now) return 'overdue'
  const end = new Date(now)
  end.setHours(24, 0, 0, 0)
  if (dueAt < end.getTime()) return 'today'
  // From the end of today (Tuesday 0:00 is 2) to Monday 0:00.
  end.setDate(end.getDate() + ((8 - end.getDay()) % 7))
  return dueAt < end.getTime() ? 'week' : 'later'
}

export type InboxSort = 'due' | 'oldest' | 'newest'
export const INBOX_SORTS: readonly { readonly value: InboxSort; readonly label: string }[] = [
  { value: 'due', label: 'Due first' },
  { value: 'oldest', label: 'Longest wait first' },
  { value: 'newest', label: 'Newest first' },
]

export interface InboxGroup {
  readonly key: DueGroup | 'all'
  readonly label: string
  readonly rows: readonly InboxRow[]
}

/** The list as it shows: under due headings, or in one run when sorted by the wait. */
export function groupInbox(
  rows: readonly InboxRow[],
  sort: InboxSort,
  now: number
): readonly InboxGroup[] {
  const since = (row: InboxRow): number => row.stepSince ?? row.submittedAt ?? 0
  if (sort !== 'due') {
    const sorted = [...rows].sort((a, b) =>
      sort === 'oldest' ? since(a) - since(b) : since(b) - since(a)
    )
    return sorted.length === 0 ? [] : [{ key: 'all', label: '', rows: sorted }]
  }
  const sorted = [...rows].sort(
    (a, b) =>
      (a.dueAt ?? Number.POSITIVE_INFINITY) - (b.dueAt ?? Number.POSITIVE_INFINITY) ||
      since(a) - since(b)
  )
  return DUE_GROUPS.map((group) => ({
    ...group,
    rows: sorted.filter((row) => dueGroupOf(row.dueAt, now) === group.key),
  })).filter((group) => group.rows.length > 0)
}

/** Which row follows when this one leaves the list: the next one, else the one before it. */
export function followingOf(order: readonly string[], id: string): string | undefined {
  const at = order.indexOf(id)
  return at < 0 ? order[0] : (order[at + 1] ?? order[at - 1])
}
