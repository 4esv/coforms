// The views that people save: a name for a set of filters. The server keeps
// them by the names of its own list parameters; the page by its address.

import { listViews, type SavedView } from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { type RequestFilter, startsDescending, VIEWS } from './requests.js'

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
  sort: null,
  order: null,
  page: null,
  open: null,
} as const

type Kept = Pick<SavedView, 'query' | 'sort' | 'order'>

/** The filters of the page in the words of GET /instances. */
export function keptOf(filter: RequestFilter): Kept {
  const state =
    filter.status !== ''
      ? filter.status
      : { overdue: 'overdue', 'no-assignee': 'unroutable', completed: 'done' }[
          filter.view as string
        ]
  const query = {
    flow: filter.form,
    step: filter.step,
    q: filter.q,
    state: state ?? '',
    starter: filter.view === 'mine' ? 'me' : '',
    assignee: filter.view === 'assigned' ? 'me' : '',
  }
  return {
    query: Object.fromEntries(Object.entries(query).filter(([, value]) => value !== '')),
    sort: filter.sort,
    order: filter.descending ? 'desc' : 'asc',
  }
}

/** The address that opens a saved view. */
export function addressOf(kept: Kept): Readonly<Record<string, string | null>> {
  const { query } = kept
  const view = query.starter === 'me' ? 'mine' : query.assignee === 'me' ? 'assigned' : null
  const usual = VIEWS.find((entry) => entry.key === (view ?? 'all'))?.sort
  const sort = kept.sort === undefined || kept.sort === usual ? null : kept.sort
  const natural = startsDescending(sort ?? usual ?? 'submitted') ? 'desc' : 'asc'
  return {
    view,
    form: query.flow ?? null,
    step: query.step ?? null,
    q: query.q ?? null,
    status: query.state ?? null,
    sort,
    order: kept.order === undefined || kept.order === natural ? null : kept.order,
  }
}

const inOrder = (kept: Kept): string =>
  JSON.stringify([Object.entries(kept.query).sort(), kept.sort, kept.order])

/** Whether the filters moved away from the view that they came from. */
export const differs = (filter: RequestFilter, saved: SavedView): boolean =>
  inOrder(keptOf(filter)) !== inOrder(saved)
