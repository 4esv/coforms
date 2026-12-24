import { expect, test } from 'vitest'
import type { FlowBoard, Submission, SubmissionCounts } from '../client/client.js'
import {
  ageOf,
  bottleneckLine,
  dueOf,
  filtersOf,
  hrefOf,
  isOwnView,
  readViews,
  stateChips,
  stepName,
  totalsOf,
  viewName,
  waitsOn,
  withView,
} from './submissions.js'

// Issue #292, VT-7, A4: what the submissions page says.

const HOUR = 3_600_000
const ana = { id: 'ana', displayName: 'Ana Ruiz' }
const lee = { id: 'lee', displayName: 'Lee Park' }
const item = (over: Partial<Submission> = {}): Submission => ({
  id: 'one',
  number: '0001',
  flowSlug: 'overload',
  version: 1,
  starter: { id: 'sam', displayName: 'Sam' },
  state: 'waiting',
  currentStep: 'registrar',
  stepIndex: 2,
  stepCount: 2,
  steps: [],
  assignees: [ana, lee],
  assigneeCount: 2,
  unroutable: false,
  overdue: false,
  revisions: 0,
  ...over,
})
const read = (query: string) => filtersOf(new URLSearchParams(query))

test('#292 the URL holds the filters, and a default stays out of it', () => {
  expect(read('submissions=1')).toEqual({ view: 'list', state: 'waiting' })
  expect(read('submissions=1&flow=leave').view).toBe('board')
  for (const url of [
    '/?submissions=1',
    '/?submissions=1&flow=leave&view=board',
    '/?submissions=1&flow=leave&view=list&state=overdue&step=chair&who=holder&q=ana',
  ]) {
    expect(hrefOf(read(url.slice(2)))).toBe(url)
  }
  expect(read('state=nonsense&who=anyone')).toEqual({ view: 'list', state: 'waiting' })
  expect(hrefOf(read('state=done&flow=leave'))).toBe('/?submissions=1&flow=leave&view=board')
})

test('#292 a row says who it waits on, and says "you" to the reader', () => {
  expect(waitsOn(item(), 'sam')).toBe('For Ana Ruiz or Lee Park')
  expect(waitsOn(item(), 'lee')).toBe('For you or Ana Ruiz')
  expect(waitsOn(item({ assigneeCount: 9 }), 'lee')).toBe('For you or 8 others')
  expect(waitsOn(item({ assignees: [ana], assigneeCount: 1 }), 'sam')).toBe('For Ana Ruiz')
  expect(waitsOn(item({ state: 'in-progress', holder: ana }), 'sam')).toBe('Open with Ana Ruiz')
  expect(waitsOn(item({ state: 'in-progress', holder: ana }), 'ana')).toBe('Open with you')
  const lost = item({ assignees: [], assigneeCount: 0, unroutable: true })
  expect(waitsOn(lost, 'sam')).toBe('Reaches nobody: its owner was told')
  expect(waitsOn(lost, 'sam', true)).toBe('Reaches nobody: choose someone')
  expect(waitsOn(item({ unroutable: true }), 'sam', true)).toBe(
    'Too few people to decide: choose someone'
  )
  expect(waitsOn(item({ state: 'done' }), 'sam')).toBe('')
})

test('#292 a row says how long, and when it is due', () => {
  const now = 100 * HOUR
  expect(ageOf(item({ stepSince: now - 3 * HOUR }), now)).toBe('3 hours')
  expect(ageOf(item({ state: 'done', doneAt: now - 48 * HOUR }), now)).toBe('Done 2 days ago')
  const rejected = item({ state: 'done', result: 'rejected', doneAt: now - 48 * HOUR })
  expect(ageOf(rejected, now)).toBe('Rejected 2 days ago')
  expect(ageOf(item({ state: 'draft' }), now)).toBe('Not sent')
  expect(dueOf(item(), now)).toBeUndefined()
  expect(dueOf(item({ dueAt: now - 2 * HOUR }), now)).toBe('Overdue 2 hours')
  expect(dueOf(item({ dueAt: now + 2 * HOUR }), now)).toBe('Due in 2 hours')
})

test('#292 an empty kind has no chip unless it is a main one or is chosen', () => {
  const counts: SubmissionCounts = {
    all: 3,
    waiting: 3,
    unclaimed: 2,
    overdue: 0,
    unroutable: 0,
    done: 0,
    rejected: 0,
    withdrawn: 0,
    cancelled: 0,
    draft: 0,
  }
  const keys = (current: Parameters<typeof stateChips>[1]) =>
    stateChips(counts, current).map((chip) => chip.key)
  expect(keys('waiting')).toEqual(['waiting', 'overdue', 'unclaimed', 'done', 'all'])
  expect(keys('cancelled')).toContain('cancelled')
})

test('#292 the board names the step that holds the flow up in words', () => {
  const step = {
    key: 'cs-chair',
    index: 2,
    form: false,
    retired: false,
    waiting: 3,
    overdue: 2,
    passes: 4,
    medianMs: 50 * HOUR,
  }
  const board: FlowBoard = {
    slug: 'overload',
    version: 1,
    steps: [step],
    totals: { waiting: 3, overdue: 2, doneThisWeek: 1, done: 5, rejected: 0, medianMs: 72 * HOUR },
    bottleneck: { step: 'cs-chair', reason: 'overdue' },
  }
  expect(stepName('cs-chair')).toBe('Cs chair')
  expect(bottleneckLine(board)).toBe('Cs chair holds this up: 2 of 3 there are overdue.')
  expect(bottleneckLine({ ...board, steps: [{ ...step, overdue: 3 }] })).toBe(
    'Cs chair holds this up: all 3 there are overdue.'
  )
  expect(bottleneckLine({ ...board, steps: [{ ...step, waiting: 2 }] })).toBe(
    'Cs chair holds this up: both there are overdue.'
  )
  expect(bottleneckLine({ ...board, bottleneck: { step: 'cs-chair', reason: 'slowest' } })).toBe(
    'Cs chair takes the longest: 2.1 days for a typical submission.'
  )
  expect(bottleneckLine({ ...board, bottleneck: undefined })).toBeUndefined()
  expect(totalsOf(board).map((entry) => `${entry.value} ${entry.label}`)).toEqual([
    '3 waiting',
    '2 overdue',
    '1 done in the last 7 days',
    '3 days from sent to done, typically',
  ])
})

test('#292 a saved view is a name and the URL of its filters', () => {
  const late = filtersOf(new URLSearchParams('submissions=1&state=overdue&who=holder'))
  expect(isOwnView(filtersOf(new URLSearchParams('submissions=1')))).toBe(false)
  expect(isOwnView(late)).toBe(true)
  expect(viewName(late)).toBe('Overdue, open with me')
  const view = { name: 'Late', href: hrefOf(late) }
  const views = withView([], view)
  expect(readViews(JSON.stringify(views))).toEqual([view])
  expect(withView(views, { ...view, name: 'My late ones' })).toEqual([
    { ...view, name: 'My late ones' },
  ])
  expect(readViews('not json')).toEqual([])
  expect(readViews(JSON.stringify([{ name: 'x', href: 'https://example.org' }, 3, null]))).toEqual(
    []
  )
})
