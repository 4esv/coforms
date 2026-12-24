// The views that people save: a name for a set of filters. The server keeps
// them by the names of its own list parameters; the page by its address.

import { listViews, type SavedView } from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import {
  DUE_FILTERS,
  PAST_FILTERS,
  periodOf,
  queryOf,
  type RequestFilter,
  startsDescending,
  VIEWS,
} from './requests.js'

export const useSavedViews = (): Query<readonly SavedView[]> =>
  useQuery(['views'], listViews, { staleMs: 60_000 })

/** The address without a filter, an order or a saved view. */
export const NO_FILTER = {
  view: null,
  saved: null,
  q: null,
  form: null,
  status: null,
  step: null,
  assignee: null,
  requester: null,
  due: null,
  submitted: null,
  updated: null,
  returned: null,
  layout: null,
  sort: null,
  order: null,
  page: null,
  open: null,
} as const

type Kept = Pick<SavedView, 'query' | 'sort' | 'order'>

/** The filters of the page in the words of GET /instances. */
export const keptOf = (filter: RequestFilter): Kept => ({
  query: queryOf(filter),
  sort: filter.sort,
  order: filter.descending ? 'desc' : 'asc',
})

/** The address that opens a saved view. */
export function addressOf(kept: Kept): Readonly<Record<string, string | null>> {
  const { query } = kept
  // Assigned to me means open; with a state it is a filter on all requests.
  const mine = query.assignee === 'me' && query.state === undefined
  const view = query.starter === 'me' ? 'mine' : mine ? 'assigned' : null
  const usual = VIEWS.find((entry) => entry.key === (view ?? 'all'))?.sort
  const sort = kept.sort === undefined || kept.sort === usual ? null : kept.sort
  const natural = startsDescending(sort ?? usual ?? 'updated') ? 'desc' : 'asc'
  const period = (name: string, known: Parameters<typeof periodOf>[2]): string | null =>
    periodOf(query[`${name}From`], query[`${name}To`], known) || null
  // Late is a state for the server and a due time for people.
  const late = query.state === 'overdue'
  return {
    view,
    form: query.flow ?? null,
    step: query.step ?? null,
    q: query.q ?? null,
    status: late ? null : (query.state ?? null),
    assignee: view === 'assigned' ? null : (query.assignee ?? null),
    requester: view === 'mine' ? null : (query.starter ?? null),
    due: late ? 'overdue' : period('due', DUE_FILTERS),
    submitted: period('submitted', PAST_FILTERS),
    updated: period('updated', PAST_FILTERS),
    returned: query.returned ?? null,
    sort,
    order: kept.order === undefined || kept.order === natural ? null : kept.order,
  }
}

const inOrder = (kept: Kept): string =>
  JSON.stringify([Object.entries(kept.query).sort(), kept.sort, kept.order])

/** Whether the filters moved away from the view that they came from. */
export const differs = (filter: RequestFilter, saved: SavedView): boolean =>
  inOrder(keptOf(filter)) !== inOrder(saved)
