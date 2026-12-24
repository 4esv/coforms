// VT-12, AS-6, I4, I6, I8, I14, ADR 0028: the saved views of the request list.
//
// A view is a name for a filter, an order and a choice of columns. Its owner
// keeps it private or shares it with a team, and then other people work from
// it, so each change is an attributed operation on the log (I14) and the views
// are a fold of them (I4), as the teams are. A view gives no right: whoever
// opens it sees the requests that they may read (I8). The functions are pure (I6).

import { configOperation, configType } from './config.js'
import type { ActorId, Log, Operation, OperationDeps } from './operation.js'

export const VIEW_CHANGE_TYPE = configType('view')

/** What a person saves. */
export type ViewDraft = {
  readonly name: string
  /** The filters of the list, by the name of their parameter. */
  readonly query: Readonly<Record<string, string>>
  readonly columns: readonly string[]
  readonly sort?: string
  readonly order?: 'asc' | 'desc'
  /** How close the rows stand; absent leaves it to the reader. */
  readonly density?: 'compact' | 'balanced'
  /** The team that sees it; absent keeps it private. */
  readonly team?: string
}

export type SavedView = ViewDraft & {
  readonly id: string
  readonly owner: ActorId
  readonly updatedAt: number
}

/** Who asks: their id, the teams that they belong to, and whether they administer the organization. */
export type ViewReader = {
  readonly id: ActorId
  readonly teams: ReadonlySet<string>
  readonly administers: boolean
}

export type ViewChange =
  | { readonly accepted: true; readonly operation: Operation }
  | { readonly accepted: false; readonly status: 403 | 404; readonly reason: string }

/** The views on the log, by name (I4). The first save names the owner, and no later one changes it. */
export function viewsOf(log: Log): readonly SavedView[] {
  const views = new Map<string, SavedView>()
  for (const { type, payload, actor, at } of log) {
    if (type !== VIEW_CHANGE_TYPE || typeof payload.view !== 'string') continue
    const id = payload.view
    if (payload.change === 'deleted') {
      views.delete(id)
      continue
    }
    const { name, query, columns, sort, order, density, team } = payload as unknown as ViewDraft
    views.set(id, {
      id,
      name,
      query,
      columns,
      ...(sort === undefined ? {} : { sort }),
      ...(order === undefined ? {} : { order }),
      ...(density === undefined ? {} : { density }),
      ...(team === undefined ? {} : { team }),
      owner: views.get(id)?.owner ?? actor ?? '',
      updatedAt: at,
    })
  }
  return [...views.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
}

/** The views that a person sees: their own, and the ones shared with a team of theirs (I8). */
export function visibleViews(log: Log, reader: ViewReader): readonly SavedView[] {
  return viewsOf(log).filter((view) => sees(view, reader))
}

function sees(view: SavedView, reader: ViewReader): boolean {
  return view.owner === reader.id || (view.team !== undefined && reader.teams.has(view.team))
}

/**
 * Save a view (I14). A new id makes one. Only its owner changes it, or an
 * administrator one that is shared. Sharing needs a place in the team, so
 * nobody fills the list of a team that is not theirs.
 */
export function saveView(
  log: Log,
  id: string,
  draft: ViewDraft,
  actor: ViewReader,
  deps: OperationDeps
): ViewChange {
  const refusal = refusalOf(log, id, actor)
  if (refusal !== undefined) return refusal
  if (draft.team !== undefined && !actor.teams.has(draft.team) && !actor.administers) {
    return { accepted: false, status: 403, reason: `you are not in the team ${draft.team}` }
  }
  return { accepted: true, operation: change({ view: id, change: 'saved', ...draft }, actor, deps) }
}

/** Delete a view (I14). The log keeps what it was. */
export function deleteView(
  log: Log,
  id: string,
  actor: ViewReader,
  deps: OperationDeps
): ViewChange {
  const held = viewsOf(log).find((view) => view.id === id)
  const refusal = held === undefined ? missing(id) : refusalOf(log, id, actor)
  if (refusal !== undefined || held === undefined) return refusal ?? missing(id)
  const payload = { view: id, change: 'deleted', name: held.name }
  return { accepted: true, operation: change(payload, actor, deps) }
}

/** Why the actor may not change a view that exists. One that they do not see is not there for them (I8). */
function refusalOf(log: Log, id: string, actor: ViewReader): ViewChange | undefined {
  const held = viewsOf(log).find((view) => view.id === id)
  if (held === undefined || held.owner === actor.id) return undefined
  if (held.team !== undefined && actor.administers) return undefined
  return sees(held, actor)
    ? { accepted: false, status: 403, reason: 'only the person who made this view can change it' }
    : missing(id)
}

function missing(id: string): ViewChange {
  return { accepted: false, status: 404, reason: `there is no view ${id}` }
}

function change(
  payload: Readonly<Record<string, unknown>>,
  actor: ViewReader,
  deps: OperationDeps
): Operation {
  return configOperation({ kind: 'view', actor: actor.id, payload }, deps)
}
