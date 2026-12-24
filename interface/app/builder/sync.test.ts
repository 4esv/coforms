import { expect, test } from 'vitest'
import type { FlowDefinition } from '../../../engine/definition.js'
import { mergeDefinitions } from '../../../engine/merge.js'
import { RequestRefused } from '../../client/client.js'
import { createHistory } from './history.js'
import {
  changedPlaces,
  type Definition,
  mergeThree,
  valueAt,
  withOrder,
  withValue,
} from './merge.js'
import { createSync, type Held, type ServerDraft, type Sync } from './sync.js'

// Issue #294, DF-3, S03, A1, A4, I15: the builder's copy of a shared draft.
// Two copies run against one double of the draft route, which merges with the
// engine's own merge as the server does. No test needs a clock or a browser.

const field = (key: string, label: string): Definition => ({ key, control: 'text', label })
const draft = (...fields: Definition[]): Definition => ({
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields, outcomes: ['submit'] },
    { key: 'chair', targets: [{ user: 'lee' }], outcomes: ['approve'] },
  ],
})
const start = draft(field('summary', 'Summary'), field('reason', 'Reason'))
const LABEL = '/steps/request/fields/summary/label'
const REASON = '/steps/request/fields/reason/label'

test('#294 the client merge agrees with the engine on every place that is not in conflict', () => {
  const edits: readonly Definition[] = [
    withValue(start, LABEL, 'Course'),
    withValue(start, REASON, 'Why'),
    withValue(start, '/undoHours', 24),
    withValue(start, '/steps/chair', undefined),
    withValue(start, '/steps/chair/skipWhen', { '<=': [{ var: 'summary' }, 2] }),
    withValue(start, '/steps/request/fields/extra', field('extra', 'Extra')),
    withOrder(start, '/steps', ['chair', 'request']),
    withOrder(start, '/steps/request/fields', ['reason', 'summary']),
  ]
  const typed = (value: Definition): FlowDefinition => value as unknown as FlowDefinition
  for (const mine of edits) {
    for (const theirs of edits) {
      const engine = mergeDefinitions(typed(start), typed(mine), typed(theirs))
      const client = mergeThree(start, mine, theirs)
      expect(client.conflicts.map((conflict) => conflict.path)).toEqual(
        engine.conflicts.map((conflict) => conflict.path)
      )
      if (engine.definition !== undefined) expect(client.definition).toEqual(engine.definition)
    }
  }
})

test('#294 two people who add a field to one step both keep it editable', () => {
  const base = withValue(start, '/steps/request/editable', ['summary', 'reason'])
  const list = '/steps/request/editable'
  const merged = mergeThree(
    base,
    withValue(base, list, ['summary', 'reason', 'mine']),
    withValue(base, list, ['reason', 'theirs'])
  )
  expect(merged.conflicts).toEqual([])
  expect(valueAt(merged.definition, list)).toEqual(['reason', 'mine', 'theirs'])
})

test('#294 a conflict keeps the local value and a removed entry returns to its place', () => {
  const merged = mergeThree(
    start,
    withValue(start, LABEL, 'Mine'),
    withValue(withValue(start, LABEL, 'Theirs'), REASON, 'Why')
  )
  expect(valueAt(merged.definition, LABEL)).toBe('Mine')
  expect(valueAt(merged.definition, REASON)).toBe('Why')
  expect(merged.conflicts).toMatchObject([{ path: LABEL, mine: 'Mine', theirs: 'Theirs' }])
  const removed = withValue(start, '/steps/request/fields/summary', undefined)
  const back = withValue(removed, '/steps/request/fields/summary', field('summary', 'S'), start)
  expect(changedPlaces(start, back)).toEqual([LABEL])
})

test('#294 undo reverses my edit and keeps what another person did since', () => {
  const history = createHistory()
  const mine = withValue(start, LABEL, 'Course')
  history.record(start, mine, LABEL, 0)
  const theirs = withValue(mine, REASON, 'Why')
  const undone = history.undo(theirs)
  expect(valueAt(undone?.definition, LABEL)).toBe('Summary')
  expect(valueAt(undone?.definition, REASON)).toBe('Why')
  const redone = history.redo(undone?.definition ?? {})
  expect(valueAt(redone?.definition, LABEL)).toBe('Course')
  expect(valueAt(redone?.definition, REASON)).toBe('Why')
  // They changed the same place after me: undo leaves it and names it.
  const over = withValue(theirs, LABEL, 'Their label')
  expect(history.undo(over)).toEqual({ definition: over, kept: [LABEL] })
  expect(history.canUndo()).toBe(false)
})

test('#294 typing in one place is one undo, a pause or another place is another', () => {
  const history = createHistory()
  let now = start
  const type = (path: string, text: string, at: number): void => {
    const next = withValue(now, path, text)
    history.record(now, next, path, at)
    now = next
  }
  type(LABEL, 'C', 0)
  type(LABEL, 'Co', 200)
  type(LABEL, 'Cou', 400)
  type(REASON, 'W', 500)
  type(REASON, 'Wh', 5000)
  now = history.undo(now)?.definition ?? {}
  expect(valueAt(now, REASON)).toBe('W')
  now = history.undo(now)?.definition ?? {}
  now = history.undo(now)?.definition ?? {}
  expect(now).toEqual(start)
  expect(history.canUndo()).toBe(false)
})

/** The draft route: it merges a write based on an older draft, or refuses it (DF-3). */
function server(): {
  current: ServerDraft
  down: boolean
  writes: number
  read: () => Promise<ServerDraft>
  write: (input: {
    version: number
    definition: Definition
    baseHash?: string
  }) => Promise<ServerDraft>
} {
  const versions = new Map<string, Definition>([['0', start]])
  const route = {
    current: { version: 1, draftHash: '0', definition: start } as ServerDraft,
    down: false,
    writes: 0,
    read: async () => {
      if (route.down) throw new TypeError('fetch failed')
      return route.current
    },
    write: async (input: { version: number; definition: Definition; baseHash?: string }) => {
      if (route.down) throw new TypeError('fetch failed')
      const base = versions.get(input.baseHash ?? '')
      const merged = mergeDefinitions(
        base as unknown as FlowDefinition,
        input.definition as unknown as FlowDefinition,
        route.current.definition as unknown as FlowDefinition
      )
      if (merged.definition === undefined) throw new RequestRefused(409, 'changed', [])
      if (input.definition.undoHours === 0) throw new RequestRefused(422, 'undoHours', [])
      const draftHash = String(versions.size)
      const definition = merged.definition as unknown as Definition
      versions.set(draftHash, definition)
      route.writes += 1
      route.current = { version: 1, draftHash, definition }
      return route.current
    },
  }
  return route
}

function copyOf(route: ReturnType<typeof server>, held?: Held) {
  const timers: (() => void)[] = []
  const remote: string[][] = []
  const kept: { value: Held | undefined } = { value: held }
  const sync: Sync = createSync(route.current, {
    read: route.read,
    write: route.write,
    onState: () => undefined,
    onRemote: (places) => remote.push([...places]),
    setTimer: (callback) => timers.push(callback),
    clearTimer: (handle) => {
      timers[(handle as number) - 1] = () => undefined
    },
    store: {
      load: () => kept.value,
      save: (value) => {
        kept.value = value
      },
    },
  })
  const fire = async (): Promise<void> => {
    const due = timers.map((callback) => callback)
    timers.fill(() => undefined)
    for (const callback of due) callback()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { sync, remote, fire, kept }
}

test('#294 A4 an edit is saving until the server answers, and reaches the other copy', async () => {
  const route = server()
  const dana = copyOf(route)
  const priya = copyOf(route)
  dana.sync.edit(withValue(dana.sync.view(), LABEL, 'Course'))
  expect(dana.sync.state()).toBe('saving')
  expect(route.writes, 'nothing is written before the pause').toBe(0)
  await dana.fire()
  expect(dana.sync.state()).toBe('saved')
  expect(dana.kept.value).toBeUndefined()
  // Priya holds an edit of another place that is not saved yet: both land.
  priya.sync.edit(withValue(priya.sync.view(), REASON, 'Why'))
  await priya.sync.refresh()
  expect(valueAt(priya.sync.view(), LABEL)).toBe('Course')
  expect(valueAt(priya.sync.view(), REASON)).toBe('Why')
  expect(priya.remote).toEqual([[LABEL]])
  await priya.sync.flush()
  await dana.sync.refresh()
  expect(dana.sync.view()).toEqual(priya.sync.view())
  expect([dana.sync.state(), priya.sync.state()]).toEqual(['saved', 'saved'])
})

test('#294 A1 a conflict shows both values, blocks nobody, and ends with a choice', async () => {
  const route = server()
  const dana = copyOf(route)
  const priya = copyOf(route)
  dana.sync.edit(withValue(dana.sync.view(), LABEL, 'Dana'))
  priya.sync.edit(withValue(priya.sync.view(), LABEL, 'Priya'))
  priya.sync.edit(withValue(priya.sync.view(), REASON, 'Why'))
  await dana.sync.flush()
  await priya.sync.flush()
  expect(priya.sync.conflicts()).toMatchObject([{ path: LABEL, mine: 'Priya', theirs: 'Dana' }])
  expect(valueAt(priya.sync.view(), LABEL), 'her words stay on her screen').toBe('Priya')
  expect(valueAt(route.current.definition, LABEL)).toBe('Dana')
  expect(valueAt(route.current.definition, REASON), 'the rest is saved').toBe('Why')
  expect(priya.sync.state()).toBe('conflict')
  // Dana goes on, and Priya sees the newer value beside hers.
  await dana.sync.refresh()
  dana.sync.edit(withValue(dana.sync.view(), LABEL, 'Dana again'))
  await dana.sync.flush()
  await priya.sync.refresh()
  expect(priya.sync.conflicts()).toMatchObject([{ theirs: 'Dana again' }])
  priya.sync.resolve(LABEL, 'mine')
  await priya.fire()
  expect(valueAt(route.current.definition, LABEL)).toBe('Priya')
  expect(priya.sync.state()).toBe('saved')
})

test('#294 a removal against a change is a conflict that either choice settles', async () => {
  for (const choice of ['mine', 'theirs'] as const) {
    const route = server()
    const dana = copyOf(route)
    const priya = copyOf(route)
    const summary = '/steps/request/fields/summary'
    dana.sync.edit(withValue(dana.sync.view(), LABEL, 'Course'))
    await dana.sync.flush()
    priya.sync.edit(withValue(priya.sync.view(), summary, undefined))
    await priya.sync.flush()
    expect(priya.sync.conflicts().map((conflict) => conflict.path)).toEqual([summary])
    priya.sync.resolve(summary, choice)
    await priya.sync.flush()
    expect(priya.sync.state()).toBe('saved')
    const held = valueAt(route.current.definition, LABEL)
    expect(held).toBe(choice === 'mine' ? undefined : 'Course')
    expect(changedPlaces(route.current.definition, priya.sync.view())).toEqual([])
  }
})

test('#294 I15 an edit made offline is kept on the device and saved when the server is back', async () => {
  const route = server()
  const dana = copyOf(route)
  route.down = true
  dana.sync.edit(withValue(dana.sync.view(), LABEL, 'Course'))
  await dana.fire()
  expect(dana.sync.state()).toBe('offline')
  // The page closes; meanwhile another person saves; a new page takes the edit up.
  route.down = false
  const priya = copyOf(route)
  priya.sync.edit(withValue(priya.sync.view(), REASON, 'Why'))
  await priya.sync.flush()
  const again = copyOf(route, dana.kept.value)
  expect(valueAt(again.sync.view(), LABEL)).toBe('Course')
  expect(valueAt(again.sync.view(), REASON)).toBe('Why')
  await again.fire()
  expect(valueAt(route.current.definition, LABEL)).toBe('Course')
  // The first page, still open, recovers by itself.
  await dana.fire()
  expect(dana.sync.state()).toBe('saved')
  expect(dana.sync.view()).toEqual(route.current.definition)
})

test('#294 A4 a refused draft says why, and the next valid edit saves', async () => {
  const route = server()
  const dana = copyOf(route)
  dana.sync.edit(withValue(dana.sync.view(), '/undoHours', 0))
  await dana.sync.flush()
  expect([dana.sync.state(), dana.sync.reason()]).toEqual(['refused', 'undoHours'])
  dana.sync.edit(withValue(dana.sync.view(), '/undoHours', 5))
  expect(dana.sync.state()).toBe('saving')
  await dana.fire()
  expect(dana.sync.state()).toBe('saved')
})
