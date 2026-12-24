// The list of requests: its filters, its built-in views and the reads behind
// it. The address of the page holds the filters, so a link opens the same list.

import {
  type InboxItem,
  listFlows,
  listInstances,
  readInbox,
  type Submission,
  type SubmissionList,
} from '../../client/client.js'
import { type Query, readOnce, useQuery } from '../lib/query.js'

/**
 * One row. `subject` and `updatedAt` come with the read that names them; until
 * the server sends them the row does without, and the column stays away.
 */
export type RequestRow = Submission & {
  readonly subject?: string
  readonly updatedAt?: number
}

export type ViewKey = 'all' | 'mine' | 'assigned' | 'overdue' | 'no-assignee' | 'completed'

/** What the page shows, as the address holds it. */
export interface RequestFilter {
  readonly view: ViewKey
  readonly q: string
  readonly form: string
  readonly status: string
  readonly step: string
  readonly sort: SortKey
  readonly page: number
  readonly size: number
}

/** The orders that the server knows. The client never sorts a page by itself: it would lie. */
export const SORTS = ['age', 'submitted', 'due'] as const
export type SortKey = (typeof SORTS)[number]

export interface BuiltInView {
  readonly key: ViewKey
  readonly label: string
  readonly sort: SortKey
}

export const VIEWS: readonly BuiltInView[] = [
  { key: 'all', label: 'All', sort: 'submitted' },
  { key: 'assigned', label: 'Assigned to me', sort: 'due' },
  { key: 'mine', label: 'My requests', sort: 'submitted' },
  { key: 'overdue', label: 'Overdue', sort: 'due' },
  { key: 'no-assignee', label: 'No assignee', sort: 'age' },
  { key: 'completed', label: 'Completed', sort: 'submitted' },
]

/** The kinds that the Status filter offers, in the words of the status table. */
export const STATUS_FILTERS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'waiting', label: 'Open' },
  { value: 'unclaimed', label: 'Waiting, not claimed' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Completed' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'cancelled', label: 'Cancelled' },
]

export const PAGE_SIZES = [25, 50, 100, 200] as const

export function filterOf(search: URLSearchParams): RequestFilter {
  const view = VIEWS.find((entry) => entry.key === search.get('view')) ?? VIEWS[0]
  const sort = SORTS.find((entry) => entry === search.get('sort')) ?? view?.sort ?? 'submitted'
  const size = Number(search.get('size'))
  return {
    view: view?.key ?? 'all',
    q: search.get('q') ?? '',
    form: search.get('form') ?? '',
    status: search.get('status') ?? '',
    step: search.get('step') ?? '',
    sort,
    page: Math.max(1, Math.trunc(Number(search.get('page'))) || 1),
    size: PAGE_SIZES.find((entry) => entry === size) ?? 50,
  }
}

const some = (text: string): string | undefined => (text === '' ? undefined : text)

/** The state that a view and the Status filter ask for together. */
function stateOf(filter: RequestFilter): string | undefined {
  if (filter.status !== '') return filter.status
  const states: Partial<Record<ViewKey, string>> = {
    overdue: 'overdue',
    'no-assignee': 'unroutable',
    completed: 'done',
  }
  return states[filter.view]
}

/**
 * Read one page. The server pages by a cursor, so the page keeps the cursors
 * that it met; an address that names a later page walks there once.
 */
const cursors = new Map<string, (string | undefined)[]>()

export async function readRequests(filter: RequestFilter): Promise<SubmissionList> {
  if (filter.view === 'assigned') return readAssigned(filter)
  const read = (limit: number, cursor?: string): Promise<SubmissionList> =>
    listInstances(
      some(filter.form),
      some(filter.step),
      stateOf(filter),
      undefined,
      filter.view === 'mine' ? 'me' : undefined,
      some(filter.q),
      filter.sort,
      limit,
      cursor
    )
  const name = JSON.stringify({ ...filter, page: 0 })
  const known = cursors.get(name) ?? [undefined]
  let at = Math.min(filter.page, known.length)
  for (;;) {
    const answer = await read(filter.size, known[at - 1])
    if (answer.nextCursor !== undefined) known[at] = answer.nextCursor
    else known.length = at
    cursors.set(name, known)
    if (at === filter.page || answer.nextCursor === undefined) return answer
    at += 1
  }
}

/**
 * What waits on the reader: the server names those requests in the inbox, and
 * the list gives their rows. Both reads are already cut to the reader (I8).
 */
async function readAssigned(filter: RequestFilter): Promise<SubmissionList> {
  const [held, free, list] = await Promise.all([
    readInbox('my'),
    readInbox('available'),
    listInstances(
      some(filter.form),
      some(filter.step),
      some(filter.status) ?? 'waiting',
      undefined,
      undefined,
      some(filter.q),
      filter.sort,
      200
    ),
  ])
  const mine = new Set([...held, ...free].map((item) => item.instanceId))
  const items = list.items.filter((row) => mine.has(row.id))
  const start = (filter.page - 1) * filter.size
  return { ...list, total: items.length, items: items.slice(start, start + filter.size) }
}

export function useRequests(filter: RequestFilter): Query<SubmissionList> {
  return useQuery(['requests', 'list', JSON.stringify(filter)], () => readRequests(filter), {
    keep: true,
    pollMs: 30_000,
  })
}

/** The number beside each view. */
export type ViewCounts = Partial<Record<ViewKey, number>>

export function useViewCounts(): ViewCounts {
  const all = useQuery(['requests', 'counts'], () =>
    listInstances(undefined, undefined, undefined, undefined, undefined, undefined, undefined, 1)
  )
  const mine = useQuery(['requests', 'counts', 'mine'], () =>
    listInstances(undefined, undefined, undefined, undefined, 'me', undefined, undefined, 1)
  )
  const inbox = useInboxItems()
  return {
    ...(all.data === undefined
      ? {}
      : {
          all: all.data.counts.all,
          overdue: all.data.counts.overdue,
          'no-assignee': all.data.counts.unroutable,
          completed: all.data.counts.done,
        }),
    ...(mine.data === undefined ? {} : { mine: mine.data.counts.all }),
    ...(inbox === undefined ? {} : { assigned: inbox.length }),
  }
}

/** Everything that waits on the reader, held or free to claim; for the Inbox count and the views. */
export function useInboxItems(): readonly InboxItem[] | undefined {
  const items = useQuery(
    ['inbox', 'items'],
    async () => (await Promise.all([readInbox('my'), readInbox('available')])).flat(),
    { pollMs: 30_000 }
  )
  return items.data
}

/** The rows that a search in the header finds: a number, a subject, a requester. */
export async function findRequests(text: string): Promise<readonly RequestRow[]> {
  const answer = await listInstances(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    text,
    'submitted',
    8
  )
  return answer.items
}

/** The forms the reader may see, by slug. */
export const useForms = () => useQuery(['forms'], listFlows, { staleMs: 60_000 })
export const readForms = () => readOnce(['forms'], listFlows)
