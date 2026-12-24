// The inbox: everything that waits on the reader, by what they can do with it.
// The server says what is theirs, what they may choose and how many there are
// (GET /inbox/requests); this puts the rows under the tabs and groups them by due.

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { type InboxRequest, listInboxRequests } from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { useSession } from '../lib/session.js'
import { STATUS, statusOf } from '../lib/words.js'

/** "Assigned to me" is everything that waits on the reader; the next two are parts of it. */
export const INBOX_TABS = [
  { key: 'assigned', label: 'Assigned to me' },
  { key: 'unclaimed', label: 'Unclaimed' },
  { key: 'returned', label: 'Returned to me' },
  { key: 'others', label: 'Waiting on others' },
] as const
export type InboxTab = (typeof INBOX_TABS)[number]['key']

export interface InboxRow extends InboxRequest {
  /** What the reader does with it: decide, claim, change and submit again, or wait. */
  readonly part: 'mine' | 'unclaimed' | 'returned' | 'others'
}

export type InboxRows = Readonly<Record<InboxTab, readonly InboxRow[]>>

/** A task that names nobody else is the reader's already, so nothing asks them to claim it. */
const partOf = (me: string, row: InboxRequest): InboxRow['part'] =>
  row.starter.id === me && statusOf(row).key === STATUS.returned.key
    ? 'returned'
    : row.canClaim && row.assigneeCount > 1
      ? 'unclaimed'
      : 'mine'

/** Put the two reads under the tabs: what waits on the reader, and their own requests that wait on others. */
export function sortInbox(
  me: string,
  assigned: readonly InboxRequest[],
  started: readonly InboxRequest[]
): InboxRows {
  const mine = assigned.map((row): InboxRow => ({ ...row, part: partOf(me, row) }))
  const known = new Set(mine.map((row) => row.id))
  return {
    assigned: mine,
    unclaimed: mine.filter((row) => row.part === 'unclaimed'),
    returned: mine.filter((row) => row.part === 'returned'),
    others: started
      .filter((row) => !known.has(row.id) && row.state !== 'draft')
      .map((row) => ({ ...row, part: 'others' })),
  }
}

/** More open work than one person decides in a day; the page says when there is more. */
export const INBOX_LIMIT = 200

export interface Inbox {
  readonly rows: InboxRows
  /** Everything that waits on the reader, also what the page did not read. */
  readonly total: number
  readonly returned: number
  /** The page read only the first of them. */
  readonly more: boolean
}

/* ---- What the reader just decided ---------------------------------------- */

/** One turn of the reader at a request: when it comes back later, it is another one. */
const turnAt = (row: Pick<InboxRow, 'currentStep' | 'stepSince'>): string =>
  `${row.currentStep} ${row.stepSince}`

/** The requests that the reader decided here, by the turn they had: they leave at once, and the server follows. */
type Left = ReadonlyMap<string, string>
let left: Left = new Map()
const watching = new Set<() => void>()
const setLeft = (next: Left): void => {
  left = next
  for (const watch of watching) watch()
}
const watchLeft = (watch: () => void): (() => void) => {
  watching.add(watch)
  return () => watching.delete(watch)
}
/** The reader decided: the request leaves the list and every count of it in the same moment. */
export const leaveInbox = (row: Pick<InboxRow, 'id' | 'currentStep' | 'stepSince'>): void =>
  setLeft(new Map(left).set(row.id, turnAt(row)))
/** The decision was undone. */
export const returnToInbox = (id: string): void => {
  if (left.has(id)) setLeft(new Map([...left].filter(([other]) => other !== id)))
}
export const useLeft = (): Left => useSyncExternalStore(watchLeft, () => left)

/** The inbox without what left it, in the rows and in the counts. */
export function withoutLeft(inbox: Inbox, gone: Left): Inbox {
  const stays = (row: InboxRow): boolean => gone.get(row.id) !== turnAt(row)
  const { assigned, unclaimed, returned, others } = inbox.rows
  const went = assigned.filter((row) => !stays(row))
  if (went.length === 0) return inbox
  return {
    ...inbox,
    rows: {
      assigned: assigned.filter(stays),
      unclaimed: unclaimed.filter(stays),
      returned: returned.filter(stays),
      others,
    },
    total: inbox.total - went.length,
    returned: inbox.returned - returned.filter((row) => !stays(row)).length,
  }
}

/** The first page of one tab: the one place that knows the order of the arguments. */
function page(tab: 'assigned' | 'started') {
  const none = undefined
  return listInboxRequests(tab, none, none, none, none, none, none, none, INBOX_LIMIT)
}

export function useInbox(): Query<Inbox> {
  const { me } = useSession()
  const gone = useLeft()
  const read = useQuery(
    ['inbox', 'rows'],
    async () => {
      const [assigned, started] = await Promise.all([page('assigned'), page('started')])
      return {
        rows: sortInbox(me.id, assigned.items, started.items),
        total: assigned.counts.assigned,
        returned: assigned.counts.returned,
        more: assigned.nextCursor !== undefined,
      }
    },
    { pollMs: 30_000 }
  )
  // Once the server answers without it, the server alone says whether it comes back.
  useEffect(() => {
    const held = read.data?.rows.assigned
    if (held === undefined) return
    for (const id of gone.keys()) if (!held.some((row) => row.id === id)) returnToInbox(id)
  }, [read.data, gone])
  const data = useMemo(
    () => (read.data === undefined ? undefined : withoutLeft(read.data, gone)),
    [read.data, gone]
  )
  return { ...read, data }
}

/** Everything that waits on the reader: the count of the navigation. */
export function useInboxCount(): { readonly total: number; readonly returned: number } | undefined {
  const { data } = useInbox()
  return data === undefined ? undefined : { total: data.total, returned: data.returned }
}

/** What waits for the reader, each request once, the one due first in front. */
export const useQueue = (): readonly InboxRow[] | undefined => useInbox().data?.rows.assigned

/** The request that waits for the reader next, and how many wait in all. */
export function useNextTask(
  except: string
): { readonly item: InboxRow | undefined; readonly left: number } | undefined {
  const queue = useQueue()?.filter((item) => item.id !== except)
  return queue === undefined ? undefined : { item: queue[0], left: queue.length }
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
