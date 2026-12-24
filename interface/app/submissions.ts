// Issue #292, VT-7, A4: what the submissions page says, apart from the DOM.
// Pure functions: the caller passes the time and the reader (I6), and the
// server already decided the rows and every number (A9).

import type { FlowBoard, Submission, SubmissionCounts } from '../client/client.js'
import { resultLabel } from './format.js'
import { span } from './performance.js'
import { duration } from './ui.js'

/** The kinds the page filters by; `all` is every submission that is not a draft. */
export const STATES = [
  { key: 'waiting', label: 'Waiting' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'unclaimed', label: 'Not opened' },
  { key: 'unroutable', label: 'Reaches nobody' },
  { key: 'done', label: 'Done' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'withdrawn', label: 'Withdrawn' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'draft', label: 'My drafts' },
  { key: 'all', label: 'All' },
] as const
export type StateKey = (typeof STATES)[number]['key']

/** What the URL of the page holds. */
export type Filters = {
  readonly flow?: string
  readonly view: 'board' | 'list' | 'time'
  readonly state: StateKey
  readonly step?: string
  /** Only what the reader holds, or only what the reader started. */
  readonly who?: 'holder' | 'starter'
  readonly q?: string
}

/** Read the filters of a URL. A flow opens on its board, everything else is a list. */
export function filtersOf(params: URLSearchParams): Filters {
  const text = (name: string): string | undefined => {
    const value = params.get(name)?.trim()
    return value === undefined || value === '' ? undefined : value
  }
  const flow = text('flow')
  const step = text('step')
  const q = text('q')
  const who = text('who')
  const view = text('view')
  const state = STATES.find((entry) => entry.key === text('state'))?.key ?? 'waiting'
  return {
    ...(flow === undefined ? {} : { flow }),
    view: flow === undefined || view === 'list' ? 'list' : view === 'time' ? 'time' : 'board',
    state,
    ...(step === undefined ? {} : { step }),
    ...(who === 'holder' || who === 'starter' ? { who } : {}),
    ...(q === undefined ? {} : { q }),
  }
}

/** The URL of some filters; a default stays out of it. */
export function hrefOf(filters: Filters): string {
  const params = new URLSearchParams({ submissions: '1' })
  if (filters.flow !== undefined) {
    params.set('flow', filters.flow)
    params.set('view', filters.view)
  }
  // The board shows every step, so the filters of the list are not its own.
  if (filters.view === 'list') {
    if (filters.state !== 'waiting') params.set('state', filters.state)
    if (filters.step !== undefined) params.set('step', filters.step)
    if (filters.who !== undefined) params.set('who', filters.who)
    if (filters.q !== undefined) params.set('q', filters.q)
  }
  return `/?${params}`
}

/** Whether the list shows less than everything of its state. */
export function isNarrowed(filters: Filters): boolean {
  return filters.step !== undefined || filters.who !== undefined || filters.q !== undefined
}

/* ---- Saved views -------------------------------------------------------- */

/** A view a person saved: a name, and the URL that holds its filters. */
export type SavedView = { readonly name: string; readonly href: string }
const MOST_VIEWS = 12

/** Whether the list shows something other than what the page opens with. */
export function isOwnView(filters: Filters): boolean {
  return hrefOf(filters) !== '/?submissions=1'
}

/** A first name for a view, from its filters: "Overdue, Travel request, open with me". */
export function viewName(filters: Filters, formTitle?: string): string {
  const state = STATES.find((entry) => entry.key === filters.state)?.label ?? ''
  return [
    state,
    formTitle,
    filters.step === undefined ? undefined : `at ${stepName(filters.step)}`,
    filters.who === undefined
      ? undefined
      : filters.who === 'holder'
        ? 'open with me'
        : 'sent by me',
    filters.q === undefined ? undefined : `"${filters.q}"`,
  ]
    .filter((part) => part !== undefined && part !== '')
    .join(', ')
}

/** The views in a stored text. What is not a view of this page is left out. */
export function readViews(text: string | null): readonly SavedView[] {
  try {
    const stored: unknown = JSON.parse(text ?? '[]')
    if (!Array.isArray(stored)) return []
    return stored
      .filter(
        (entry): entry is SavedView =>
          typeof entry?.name === 'string' &&
          typeof entry.href === 'string' &&
          entry.href.startsWith('/?submissions=1')
      )
      .slice(0, MOST_VIEWS)
      .map(({ name, href }) => ({ name, href }))
  } catch {
    return []
  }
}

/** The views with one more, or with a new name for one that is there. */
export function withView(views: readonly SavedView[], view: SavedView): readonly SavedView[] {
  const known = views.some((entry) => entry.href === view.href)
  return known
    ? views.map((entry) => (entry.href === view.href ? view : entry))
    : [...views, view].slice(-MOST_VIEWS)
}

/** The filter chips with their counts. A kind that is empty shows only when it is a main one or is chosen. */
export function stateChips(
  counts: SubmissionCounts,
  current: StateKey
): readonly { readonly key: StateKey; readonly label: string; readonly count: number }[] {
  const always: readonly StateKey[] = ['waiting', 'overdue', 'done', 'all']
  return STATES.map((entry) => ({ ...entry, count: counts[entry.key] })).filter(
    (entry) => entry.count > 0 || entry.key === current || always.includes(entry.key)
  )
}

/** A step key as people read it: "cs-chair" is "Cs chair". */
export function stepName(key: string): string {
  const words = key.replace(/[-_.]+/g, ' ').trim()
  return words === '' ? key : words.charAt(0).toUpperCase() + words.slice(1)
}

/** Whether a step of the submission is open. */
export function isWaiting(item: Submission): boolean {
  return item.state === 'waiting' || item.state === 'in-progress'
}

/**
 * Who the submission waits on, in words. `mayAssign` is whether the reader runs
 * the form, and so can choose somebody for a step that reached nobody (I10).
 */
export function waitsOn(item: Submission, reader: string, mayAssign = false): string {
  if (!isWaiting(item)) return ''
  const name = (person: { readonly id: string; readonly displayName: string }): string =>
    person.id === reader ? 'you' : person.displayName
  if (item.holder !== undefined) return `Open with ${name(item.holder)}`
  if (item.unroutable || item.assigneeCount === 0) {
    // A group step can have some people and still too few to finish (AS-7).
    const why = item.assigneeCount === 0 ? 'Reaches nobody' : 'Too few people to decide'
    return mayAssign ? `${why}: choose someone` : `${why}: its owner was told`
  }
  // The reader comes first: "you or 2 others" is what they look for.
  const people = [...item.assignees].sort(
    (a, b) => Number(b.id === reader) - Number(a.id === reader)
  )
  const [first, second] = people
  if (first === undefined) return `For ${item.assigneeCount} people`
  if (item.assigneeCount === 1) return `For ${name(first)}`
  if (item.assigneeCount === 2 && second !== undefined)
    return `For ${name(first)} or ${name(second)}`
  return `For ${name(first)} or ${item.assigneeCount - 1} others`
}

/** Where it stands in time: how long at the step, or when it ended. */
export function ageOf(item: Submission, now: number): string {
  if (isWaiting(item)) {
    return item.stepSince === undefined ? '' : duration(now - item.stepSince)
  }
  if (item.state === 'draft') return 'Not sent'
  const label =
    item.result !== undefined
      ? resultLabel(item.result)
      : item.state === 'done'
        ? 'Done'
        : item.state === 'withdrawn'
          ? 'Withdrawn'
          : 'Cancelled'
  return item.doneAt === undefined ? label : `${label} ${duration(now - item.doneAt)} ago`
}

/** The due time of the open step, or undefined when it has none. */
export function dueOf(item: Submission, now: number): string | undefined {
  if (item.dueAt === undefined) return undefined
  return item.dueAt < now
    ? `Overdue ${duration(now - item.dueAt)}`
    : `Due in ${duration(item.dueAt - now)}`
}

/** The step that holds the flow up, as one sentence; undefined when none stands out. */
export function bottleneckLine(board: FlowBoard): string | undefined {
  const { bottleneck } = board
  const step = board.steps.find((entry) => entry.key === bottleneck?.step)
  if (bottleneck === undefined || step === undefined) return undefined
  const name = stepName(step.key)
  if (bottleneck.reason === 'overdue') {
    return step.overdue === step.waiting
      ? `${name} holds this up: ${step.waiting === 1 ? 'the one submission there is' : `${step.waiting === 2 ? 'both' : `all ${step.waiting}`} there are`} overdue.`
      : `${name} holds this up: ${step.overdue} of ${step.waiting} there are overdue.`
  }
  return `${name} takes the longest: ${span(step.medianMs ?? 0)} for a typical submission.`
}

/** The numbers of a flow, each with its words. */
export function totalsOf(board: FlowBoard): readonly {
  readonly value: string
  readonly label: string
  readonly late?: boolean
  /** Left out where there is little room. */
  readonly extra?: boolean
}[] {
  const { totals } = board
  return [
    { value: String(totals.waiting), label: 'waiting' },
    ...(totals.overdue === 0
      ? []
      : [{ value: String(totals.overdue), label: 'overdue', late: true }]),
    { value: String(totals.doneThisWeek), label: 'done in the last 7 days' },
    ...(totals.rejected === 0 ? [] : [{ value: String(totals.rejected), label: 'rejected' }]),
    ...(totals.medianMs === undefined
      ? []
      : [{ value: span(totals.medianMs), label: 'from sent to done, typically', extra: true }]),
  ]
}
