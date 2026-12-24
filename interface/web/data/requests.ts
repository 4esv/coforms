// The list of requests: its filters, its built-in views and the reads behind
// it. The address of the page holds the filters, so a link opens the same list.

import {
  type InboxItem,
  listFlows,
  listInstances,
  readFlow,
  readFlowBoard,
  readInbox,
  type Submission,
  type SubmissionList,
} from '../../client/client.js'
import { type Query, readOnce, useQuery } from '../lib/query.js'

/** One row of the list. */
export type RequestRow = Submission

export type ViewKey = 'all' | 'mine' | 'assigned' | 'overdue' | 'no-assignee' | 'completed'

/** What the page shows, as the address holds it. */
export interface RequestFilter {
  readonly view: ViewKey
  readonly q: string
  readonly form: string
  /** One or more of STATUS_FILTERS, with commas between. */
  readonly status: string
  readonly step: string
  /** A person, `me` or `unassigned`. */
  readonly assignee: string
  /** A person or `me`. */
  readonly requester: string
  /** A period of DUE_FILTERS or PAST_FILTERS, or `2026-12-01..2026-12-12`. */
  readonly due: string
  readonly submitted: string
  readonly updated: string
  /** `1` for the requests that somebody sent back. */
  readonly returned: string
  readonly sort: string
  readonly descending: boolean
  /** The saved view that the filters came from, if any. */
  readonly saved: string
  readonly page: number
  readonly size: number
  readonly layout: 'table' | 'board'
}

/** The filters that a person sets beside the view, by their name in the address. */
export const FILTERS = [
  'q',
  'status',
  'form',
  'step',
  'assignee',
  'requester',
  'due',
  'submitted',
  'updated',
  'returned',
] as const
export const isNarrowed = (filter: RequestFilter): boolean =>
  FILTERS.some((name) => filter[name] !== '')

/** The orders that the server knows. The client never sorts a page by itself: it would lie. */
export const SORTS = [
  'submitted',
  'due',
  'updated',
  'number',
  'subject',
  'form',
  'step',
  'assignee',
  'requester',
  'age',
] as const
export type SortKey = (typeof SORTS)[number]
/** An answer of the chosen form is an order too: `field:total`. */
const sortOf = (name: string | null): string | undefined =>
  SORTS.find((entry) => entry === name) ?? (name?.startsWith('field:') ? name : undefined)
const NEWEST_FIRST: ReadonlySet<string> = new Set(['submitted', 'updated', 'number', 'age'])
/** The direction of an order when nobody chose one: times newest first, words from A. */
export const startsDescending = (sort: string): boolean => NEWEST_FIRST.has(sort)

export interface BuiltInView {
  readonly key: ViewKey
  readonly label: string
  readonly sort: SortKey
}

export const VIEWS: readonly BuiltInView[] = [
  { key: 'all', label: 'All', sort: 'updated' },
  { key: 'assigned', label: 'Assigned to me', sort: 'due' },
  { key: 'mine', label: 'My requests', sort: 'submitted' },
  { key: 'overdue', label: 'Overdue', sort: 'due' },
  { key: 'no-assignee', label: 'No assignee', sort: 'age' },
  { key: 'completed', label: 'Completed', sort: 'updated' },
]

/** The kinds that the Status filter offers, in the words of the status table. */
export const STATUS_FILTERS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'waiting', label: 'Open' },
  { value: 'unclaimed', label: 'Open, not claimed' },
  { value: 'unroutable', label: 'No assignee' },
  { value: 'done', label: 'Completed' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'cancelled', label: 'Cancelled' },
]

interface Period {
  readonly value: string
  readonly label: string
  /** The first and the last day, as the server counts them from today. */
  readonly from?: string
  readonly to?: string
}
export const DUE_FILTERS: readonly Period[] = [
  { value: 'overdue', label: 'Overdue', to: 'today-0' },
  { value: 'today', label: 'Today', from: 'today', to: 'today' },
  { value: '7d', label: 'Next 7 days', from: 'today', to: 'today+7' },
  { value: '30d', label: 'Next 30 days', from: 'today', to: 'today+30' },
]
export const PAST_FILTERS: readonly Period[] = [
  { value: 'today', label: 'Today', from: 'today' },
  { value: '7d', label: 'Last 7 days', from: 'today-7' },
  { value: '30d', label: 'Last 30 days', from: 'today-30' },
  { value: '90d', label: 'Last 90 days', from: 'today-90' },
]

/** The days of a period, as the parameters of the list. */
function daysOf(value: string, known: readonly Period[]): { from?: string; to?: string } {
  const period = known.find((entry) => entry.value === value)
  if (period !== undefined) {
    return {
      ...(period.from === undefined ? {} : { from: period.from }),
      ...(period.to === undefined ? {} : { to: period.to }),
    }
  }
  const [from, to] = value.split('..')
  return from && to ? { from, to } : {}
}

/** The period of some days: the way back of `daysOf`. */
export function periodOf(
  from: string | undefined,
  to: string | undefined,
  known: readonly Period[]
): string {
  const period = known.find((entry) => entry.from === from && entry.to === to)
  return period?.value ?? (from !== undefined && to !== undefined ? `${from}..${to}` : '')
}

export const PAGE_SIZES = [25, 50, 100, 200] as const

export function filterOf(search: URLSearchParams): RequestFilter {
  const text = (name: string): string => search.get(name) ?? ''
  const view = VIEWS.find((entry) => entry.key === search.get('view')) ?? VIEWS[0]
  const sort = sortOf(search.get('sort')) ?? view?.sort ?? 'updated'
  const size = Number(search.get('size'))
  const form = text('form')
  return {
    view: view?.key ?? 'all',
    q: text('q'),
    form,
    status: text('status'),
    step: form === '' ? '' : text('step'),
    assignee: text('assignee'),
    requester: text('requester'),
    due: text('due'),
    submitted: text('submitted'),
    updated: text('updated'),
    returned: text('returned'),
    sort: form === '' && sort.startsWith('field:') ? 'updated' : sort,
    descending:
      search.get('order') === null ? startsDescending(sort) : search.get('order') === 'desc',
    saved: text('saved'),
    page: Math.max(1, Math.trunc(Number(search.get('page'))) || 1),
    size: PAGE_SIZES.find((entry) => entry === size) ?? 50,
    layout: search.get('layout') === 'board' && form !== '' ? 'board' : 'table',
  }
}

/** The state that a view asks for. */
const VIEW_STATE: Partial<Record<ViewKey, string>> = {
  overdue: 'overdue',
  'no-assignee': 'unroutable',
  completed: 'done',
}

/** The parameters of GET /instances that say a filter, by their names there. */
export type RequestQuery = Readonly<Record<string, string>>

/** The filters of the page in the words of the server: for a read, and for a saved view. */
export function queryOf(filter: RequestFilter): RequestQuery {
  const { view, status, assignee, requester } = filter
  const late = filter.due === 'overdue'
  const due = daysOf(filter.due, DUE_FILTERS)
  const submitted = daysOf(filter.submitted, PAST_FILTERS)
  const updated = daysOf(filter.updated, PAST_FILTERS)
  const state = status !== '' ? status : (VIEW_STATE[view] ?? (late ? 'overdue' : ''))
  const query: Record<string, string | undefined> = {
    flow: filter.form,
    step: filter.step,
    q: filter.q,
    state,
    starter: view === 'mine' ? 'me' : requester,
    assignee: view === 'assigned' ? 'me' : assignee,
    ...(late && state === 'overdue' ? {} : { dueFrom: due.from, dueTo: due.to }),
    submittedFrom: submitted.from,
    submittedTo: submitted.to,
    updatedFrom: updated.from,
    updatedTo: updated.to,
    returned: filter.returned,
  }
  return Object.fromEntries(
    Object.entries(query).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== ''
    )
  )
}

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

export interface ListRead {
  readonly sort?: string
  readonly descending?: boolean
  readonly limit?: number
  readonly cursor?: string | undefined
  /** The answers of the form that the rows show, by their keys. */
  readonly fields?: readonly string[]
}

/** Read the requests of some filters: the one place that knows the order of the arguments. */
export function listRequests(query: RequestQuery, read: ListRead = {}): Promise<SubmissionList> {
  const { fields = [] } = read
  return listInstances(
    query.flow,
    query.step,
    query.state,
    query.holder,
    query.starter,
    query.q,
    read.sort,
    read.limit,
    read.cursor,
    read.descending === undefined ? undefined : read.descending ? 'desc' : 'asc',
    query.assignee,
    query.dueFrom,
    query.dueTo,
    query.updatedFrom,
    query.updatedTo,
    fields.length === 0 ? undefined : fields.join(','),
    query.submittedFrom,
    query.submittedTo,
    query.returned === '1' ? '1' : undefined,
    ZONE
  )
}

/**
 * Read one page. The server pages by a cursor, which holds the last row and no
 * size, so the page keeps every cursor that it met by the number of rows before
 * it, and reaches a far page in steps of the largest size.
 */
const cursors = new Map<string, Map<number, string>>()
const STEP = 200

export async function readRequests(
  filter: RequestFilter,
  fields: readonly string[] = []
): Promise<SubmissionList> {
  const query = queryOf(filter)
  const { sort, descending, size } = filter
  const name = JSON.stringify([query, sort, descending])
  const known = cursors.get(name) ?? new Map<number, string>()
  cursors.set(name, known)
  const target = (filter.page - 1) * size
  let at = Math.max(0, ...[...known.keys()].filter((offset) => offset <= target))
  while (at < target) {
    const limit = Math.min(STEP, target - at)
    const answer = await listRequests(query, { sort, descending, limit, cursor: known.get(at) })
    // The list is shorter than the page that the address names: show its end.
    if (answer.nextCursor === undefined) {
      const page = Math.max(1, Math.ceil(answer.total / size))
      return page >= filter.page ? answer : readRequests({ ...filter, page }, fields)
    }
    at += limit
    known.set(at, answer.nextCursor)
  }
  const cursor = known.get(at)
  const answer = await listRequests(query, { sort, descending, limit: size, cursor, fields })
  if (answer.nextCursor !== undefined) known.set(at + size, answer.nextCursor)
  return answer
}

/** The most rows that one file or one count of the page reads. */
const EXPORT_LIMIT = 10_000

/** Every request of the filters, for a file: page by page, in the order of the table. */
export async function readAllRequests(
  filter: RequestFilter,
  fields: readonly string[]
): Promise<readonly RequestRow[]> {
  const rows: RequestRow[] = []
  const { sort, descending } = filter
  let cursor: string | undefined
  do {
    const answer = await listRequests(queryOf(filter), {
      sort,
      descending,
      limit: STEP,
      cursor,
      fields,
    })
    rows.push(...answer.items)
    cursor = answer.nextCursor
  } while (cursor !== undefined && rows.length < EXPORT_LIMIT)
  return rows
}

export function useRequests(
  filter: RequestFilter | undefined,
  fields: readonly string[] = []
): Query<SubmissionList> {
  return useQuery(
    filter === undefined
      ? null
      : ['requests', 'list', JSON.stringify({ ...filter, saved: '' }), fields.join(',')],
    () => readRequests(filter as RequestFilter, fields),
    { keep: true, pollMs: 30_000 }
  )
}

/** The requests that wait at one step, or that ended this week, for a column of the board. */
export function useStepRequests(filter: RequestFilter, step: string | undefined) {
  const query: RequestQuery =
    step === undefined
      ? { ...queryOf({ ...filter, due: '' }), state: 'done', updatedFrom: 'today-7' }
      : { ...queryOf({ ...filter, step }) }
  return useQuery(
    ['requests', 'board', JSON.stringify(query)],
    () =>
      listRequests(
        query,
        step === undefined
          ? { sort: 'updated', limit: BOARD_ROWS }
          : { sort: 'due', descending: false, limit: BOARD_ROWS }
      ),
    { pollMs: 30_000 }
  )
}
export const BOARD_ROWS = 50

/** The steps of one form, with what waits at each. */
export const useFormBoard = (slug: string) =>
  useQuery(slug === '' ? null : ['requests', 'form-board', slug], () => readFlowBoard(slug), {
    staleMs: 60_000,
  })

/** The published definition of one form, for the columns of its answers. */
export const useFormDefinition = (slug: string) =>
  useQuery(slug === '' ? null : ['forms', 'published', slug], () => readFlow(slug), {
    staleMs: 300_000,
  })

/** The number beside each view. */
export type ViewCounts = Partial<Record<ViewKey, number>>

export function useViewCounts(): ViewCounts {
  const poll = { pollMs: 60_000 }
  const all = useQuery(['requests', 'counts'], () => listRequests({}, { limit: 1 }), poll)
  const mine = useQuery(
    ['requests', 'counts', 'mine'],
    () => listRequests({ starter: 'me' }, { limit: 1 }),
    poll
  )
  const assigned = useQuery(
    ['requests', 'counts', 'assigned'],
    () => listRequests({ assignee: 'me' }, { limit: 1 }),
    poll
  )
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
    ...(assigned.data === undefined ? {} : { assigned: assigned.data.total }),
  }
}

/** How many requests each saved view shows its reader, by the id of the view. */
export function useSavedCounts(
  views: readonly { readonly id: string; readonly query: RequestQuery }[]
): Readonly<Record<string, number>> {
  const counts = useQuery(
    views.length === 0
      ? null
      : ['requests', 'counts', 'saved', JSON.stringify(views.map(({ id, query }) => [id, query]))],
    async () =>
      Object.fromEntries(
        await Promise.all(
          views.map(async ({ id, query }) => [id, (await listRequests(query, { limit: 1 })).total])
        )
      ) as Record<string, number>,
    { pollMs: 60_000, keep: true }
  )
  return counts.data ?? {}
}

/** How many requests the reader began and did not submit. */
export const useDraftCount = (): number | undefined =>
  useQuery(
    ['requests', 'drafts', 'count'],
    () => listInstances(undefined, undefined, 'draft', undefined, 'me', undefined, undefined, 1),
    { staleMs: 60_000 }
  ).data?.total

/** Everything that waits on the reader, held or free to claim; for the Inbox count and the views. */
export function useInboxItems(): readonly InboxItem[] | undefined {
  const items = useQuery(
    ['inbox', 'items'],
    async () => (await Promise.all([readInbox('my'), readInbox('available')])).flat(),
    { pollMs: 30_000 }
  )
  return items.data
}

/** The forms the reader may see, by slug. */
export const useForms = () => useQuery(['forms'], listFlows, { staleMs: 60_000 })
export const readForms = () => readOnce(['forms'], listFlows)
