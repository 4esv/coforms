import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { compileRules } from '../engine/compile.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { classifyChange } from '../engine/edit.js'
import { contentHash } from '../engine/instance.js'
import { mergeDefinitions } from '../engine/merge.js'
import {
  addField,
  addStep,
  removeStep,
  renameStep,
  stepName,
  stepOf,
} from '../interface/app/builder/edits.js'
import { valueAt } from '../interface/app/builder/merge.js'
import { type BuilderModel, conditionOf } from '../interface/app/builder/model.js'
import { divideStep } from '../interface/app/builder/parts.js'
import type { openRealtime, Present, RealtimeOptions } from '../interface/app/realtime.js'
import { setClient } from '../interface/client/client.js'
import {
  changedWords,
  conflictName,
  placeOfConflict,
  tabOfConflict,
  whereWords,
  whoWords,
} from '../interface/web/screens/builder/state/places.js'
import { problemsOf } from '../interface/web/screens/builder/state/problems.js'
import { addSection } from '../interface/web/screens/builder/state/sections.js'
import {
  dropField,
  editField,
  renameEverywhere,
} from '../interface/web/screens/builder/state/shared.js'
import { type BuilderStore, openBuilder } from '../interface/web/screens/builder/state/store.js'
import { addStepAt, setOutcomeWay } from '../interface/web/screens/builder/workflow/acts.js'

// Issue #294, DF-3, RT-2, S03, A1, A4, A5: two people in one form, as each of
// them sees it. Two open forms of the interface run against a double of the
// draft route that parses, merges and refuses with the engine, as the server
// does, and tells the others of a save at once. Nothing may be lost, and no
// draft may stop to be valid, without words on the page.

const FORM = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'city', control: 'text', label: 'City' },
        { key: 'cost', control: 'number', label: 'Cost' },
      ],
      outcomes: ['submit'],
    },
    { key: 'manager', targets: [{ 'manager-of': 'starter' }], outcomes: ['approve'] },
    { key: 'finance', targets: [{ user: 'lee' }], outcomes: ['approve'] },
  ],
}
const CITY = '/steps/request/fields/city/label'
const SLUG = 'travel'
const NAMES: Readonly<Record<string, string>> = {
  dana: 'Dana Ruiz',
  priya: 'Priya Shah',
  omar: 'Omar Haddad',
}
/** What each person may do now: build, edit words only, or nothing. */
type Right = 'build' | 'edit' | 'none'

type Desk = {
  right: Record<string, Right>
  down: Set<string>
  version: number
  definition: FlowDefinition
  savedBy: string | undefined
  /** What the log says, which a save of the builder reaches only later (ADR 0022). */
  log: { type: string; actor: string }[]
  readonly bases: Map<string, FlowDefinition>
  readonly live: Map<string, RealtimeOptions>
  readonly where: Map<string, string | undefined>
}

const speaker = new AsyncLocalStorage<string>()
let desk: Desk
const open: BuilderStore[] = []

const answer = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function tell(eventType: string): void {
  for (const [who, options] of desk.live) {
    if (desk.down.has(who)) continue
    speaker.run(who, () => options.onChanged({ seq: 1, eventType, flow: SLUG }))
  }
}

function put(who: string, body: { version: number; definition: unknown; baseHash?: string }) {
  let definition: FlowDefinition
  try {
    definition = compileRules(parse(JSON.stringify(body.definition)))
  } catch (error) {
    return answer({ error: `the definition is not valid: ${(error as Error).message}` }, 422)
  }
  if (body.version !== desk.version) return answer({ error: 'the version is stale' }, 409)
  if (body.baseHash !== undefined && body.baseHash !== contentHash(desk.definition)) {
    const base = desk.bases.get(body.baseHash)
    if (base === undefined) return answer({ error: 'the draft moved on' }, 409)
    const merged = mergeDefinitions(base, definition, desk.definition)
    if (merged.definition === undefined) return answer({ error: 'the same places' }, 409)
    try {
      definition = compileRules(parse(JSON.stringify(merged.definition)))
    } catch (error) {
      return answer({ error: `the merged draft is not valid: ${(error as Error).message}` }, 409)
    }
  }
  const structural = classifyChange(desk.definition, definition).some(
    (change) => change.class === 'structural'
  )
  if (desk.right[who] === 'none' || (structural && desk.right[who] === 'edit')) {
    return answer({ error: `the change requires the scope flow.build on flow:${SLUG}` }, 403)
  }
  desk.definition = definition
  desk.bases.set(contentHash(definition), definition)
  desk.savedBy = who
  tell('config.definition.changed@1')
  return answer(draft())
}

const draft = () => ({
  slug: SLUG,
  version: desk.version,
  draftHash: contentHash(desk.definition),
  definition: desk.definition,
  savedBy: desk.savedBy,
})

async function route(input: unknown, init?: RequestInit): Promise<Response> {
  const who = speaker.getStore() ?? ''
  const path = String(input).replace('http://test', '').replace(/\?.*$/, '')
  await Promise.resolve()
  if (desk.down.has(who)) throw new TypeError('fetch failed')
  if (path === `/api/v1/flows/${SLUG}/draft`) {
    if (init?.method === 'PUT') return put(who, JSON.parse(String(init.body)))
    return desk.right[who] === 'none' ? answer({ error: 'no flow scope' }, 403) : answer(draft())
  }
  if (path === '/api/v1/flows') return answer([{ slug: SLUG, title: 'Travel', draftVersion: 1 }])
  if (path === '/api/v1/log') return answer(desk.log)
  return answer({ error: 'not for this person' }, 403)
}

const present = (): readonly Present[] =>
  [...desk.where].map(([id, where]) => ({
    id,
    displayName: NAMES[id] ?? id,
    ...(where === undefined ? {} : { where }),
  }))
const showPresence = (): void => {
  for (const options of desk.live.values()) options.onPresence?.(present())
}

const connectAs =
  (who: string): typeof openRealtime =>
  (options) => {
    desk.live.set(who, options)
    desk.where.set(who, undefined)
    return {
      mode: () => 'live',
      presence: (where) => {
        desk.where.set(who, where)
        showPresence()
      },
      pointer: () => undefined,
      close: () => {
        desk.live.delete(who)
        desk.where.delete(who)
      },
    }
  }

/** A person at the form: what they see, and what they do as themselves. */
type Seat = {
  readonly see: () => ReturnType<BuilderStore['get']>
  readonly act: (what: (builder: ReturnType<BuilderStore['get']>) => unknown) => Promise<void>
  readonly change: (place: string, change: (model: BuilderModel) => void) => Promise<void>
  readonly label: (key: string, text: string) => Promise<void>
}

async function sit(who: string): Promise<Seat> {
  const store = await speaker.run(who, () =>
    openBuilder({
      slug: SLUG,
      me: who,
      may: { text: true, build: true, publish: true, grant: false },
      people: Object.entries(NAMES).map(([id, displayName]) => ({ id, displayName })),
      connect: connectAs(who),
    })
  )
  open.push(store)
  speaker.run(who, () => desk.live.get(who)?.onMode('live'))
  showPresence()
  await vi.advanceTimersByTimeAsync(1000)
  const act: Seat['act'] = async (what) => {
    speaker.run(who, () => void what(store.get()))
    await vi.advanceTimersByTimeAsync(0)
  }
  const change: Seat['change'] = (place, mutate) => act((builder) => builder.edit(place, mutate))
  return {
    see: () => store.get(),
    act,
    change,
    label: (key, text) =>
      change(`step:request/field:${key}/label`, (model) =>
        editField(model, key, (field) => {
          field.label = text
        })
      ),
  }
}

/** The pause of a typist, and what follows from the save. */
const settle = (ms = 1000): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const saved = (path: string): unknown => valueAt(desk.definition, path)

beforeEach(() => {
  vi.useFakeTimers()
  // A timer goes on as the person who set it.
  const later = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (callback: () => void, ms?: number) =>
    later(AsyncResource.bind(callback), ms)
  )
  const definition = parse(JSON.stringify(FORM))
  desk = {
    right: { dana: 'build', priya: 'build', omar: 'build' },
    down: new Set(),
    version: 1,
    definition,
    savedBy: undefined,
    log: [{ type: 'config.definition.changed@1', actor: 'omar' }],
    bases: new Map([[contentHash(definition), definition]]),
    live: new Map(),
    where: new Map(),
  }
  setClient({ baseUrl: 'http://test', token: 'none' })
  vi.stubGlobal('fetch', route)
})

afterEach(() => {
  for (const store of open.splice(0)) store.close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('#294 RT-2 a change carries the name of the person who saved it, not of an earlier one in the log', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await sit('omar')
  await dana.label('city', 'Town')
  await settle()
  // The save of Dana waits beside the log, whose last change is one of Omar (ADR 0022).
  expect(priya.see().authors.get('step:request/field:city')).toBe('Dana Ruiz')
})

test('#294 A1 two people edit one label within a second: each sees both values, and one choice ends it', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await Promise.all([dana.label('city', 'Town'), priya.label('city', 'Place')])
  await settle()
  const [late, first] = priya.see().conflicts.length > 0 ? [priya, 'Town'] : [dana, 'Place']
  expect(late.see().conflicts).toMatchObject([{ path: CITY, theirs: first }])
  expect(saved(CITY)).toBe(first)
  // The rest of the form goes on saving beside the open question.
  await late.label('cost', 'Price')
  await settle()
  expect(saved('/steps/request/fields/cost/label')).toBe('Price')
  await late.act((builder) => builder.resolve(CITY, 'mine'))
  await settle()
  expect(dana.see().definition).toEqual(priya.see().definition)
  expect(saved(CITY)).not.toBe(first)
})

test('#294 A1 a field that I removed and another person changed shows its conflict at the step', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  const cost = '/steps/request/fields/cost'
  await dana.label('cost', 'Amount')
  await priya.change('remove', (model) => dropField(model, 'request', 'cost'))
  await settle()
  const { model, conflicts } = priya.see()
  const [conflict] = conflicts
  if (conflict === undefined) throw new Error('no conflict')
  expect(conflict).toMatchObject({ path: cost, mine: undefined, theirs: { label: 'Amount' } })
  expect(placeOfConflict(model, cost), 'the field has no place of its own any more').toBe(
    'step:request'
  )
  expect(tabOfConflict(model, cost, 'settings')).toBe('fields')
  expect(conflictName(model, conflict)).toBe('Amount')
  await priya.act((builder) => builder.resolve(cost, 'theirs'))
  await settle()
  expect(priya.see().model).toEqual(dana.see().model)
})

test('#294 A1 a step that I removed and another person changed shows its conflict at the form', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await Promise.all([
    dana.change('step:finance/outcomes', (model) => {
      const step = stepOf(model, 'finance')
      if (step !== undefined) step.outcomes = 'approve, reject'
    }),
    priya.change('steps/remove', (model) => removeStep(model, 'finance')),
  ])
  await settle()
  const { model, conflicts } = priya.see()
  expect(conflicts.map((entry) => entry.path)).toEqual(['/steps/finance'])
  expect(placeOfConflict(model, '/steps/finance')).toBe('flow')
  expect(tabOfConflict(model, '/steps/finance', 'workflow')).toBe('settings')
  await priya.act((builder) => builder.resolve('/steps/finance', 'mine'))
  await settle()
  expect(dana.see().model.steps.map((step) => step.key)).toEqual(['request', 'manager'])
})

test('#294 WF-6 a step gets parts while another person changes who decides: one choice, and both are valid', async () => {
  for (const [first, choice] of [
    ['parts', 'mine'],
    ['parts', 'theirs'],
    ['people', 'mine'],
    ['people', 'theirs'],
    ['all', 'mine'],
    ['all', 'theirs'],
  ] as const) {
    desk.definition = parse(JSON.stringify(FORM))
    desk.bases.set(contentHash(desk.definition), desk.definition)
    const dana = await sit('dana')
    const priya = await sit('priya')
    const divide = (seat: Seat): Promise<void> =>
      seat.change('step:finance/who', (model) => {
        const step = stepOf(model, 'finance')
        if (step === undefined) return
        divideStep(step)
        for (const part of step.parts) part.targets = ['user:kim']
      })
    const appoint = (seat: Seat): Promise<void> =>
      seat.change('step:finance/who', (model) => {
        const step = stepOf(model, 'finance')
        if (step === undefined) return
        if (first === 'all') step.completion = 'all'
        else step.targets = ['user:omar']
      })
    // Dana saves first. Priya's page then holds the conflict.
    await (first === 'parts' ? divide(dana) : appoint(dana))
    await (first === 'parts' ? appoint(priya) : divide(priya))
    await settle()
    const at = '/steps/finance/targets'
    expect(priya.see().conflicts.map((entry) => entry.path)).toEqual([at])
    expect(priya.see().save.state, 'an open question refuses nothing').toBe('conflict')
    const [conflict] = priya.see().conflicts
    const words = [conflict?.mine, conflict?.theirs].map((value) => whoWords(priya.see(), value))
    expect(words).toContain('Part 1: Unknown person; Part 2: Unknown person')
    await priya.act((builder) => builder.resolve(at, choice))
    await settle()
    expect([priya.see().save.state, priya.see().save.reason]).toEqual(['saved', ''])
    expect(dana.see().definition).toEqual(priya.see().definition)
    const divided = (first === 'parts') === (choice === 'theirs')
    expect(stepOf(dana.see().model, 'finance')?.parts.length).toBe(divided ? 2 : 0)
    for (const store of open.splice(0)) store.close()
    await settle()
  }
})

test('#294 A1 a condition reads a field that another person removes: both are told, in words', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await Promise.all([
    dana.change('remove', (model) => dropField(model, 'request', 'cost')),
    priya.change('step:finance/skip', (model) => {
      const step = stepOf(model, 'finance')
      if (step !== undefined) step.skipWhen = conditionOf({ '<': [{ var: 'cost' }, 50] })
    }),
  ])
  await settle()
  const words = 'A condition of Finance reads a field that does not exist: cost'
  expect(priya.see().notice?.words).toBe(`Dana Ruiz removed Cost. ${words}`)
  expect(problemsOf(dana.see().model).map((entry) => entry.words)).toEqual([words])
  // Dana takes her removal back, and the form is whole again.
  await dana.act((builder) => builder.undo())
  await settle()
  expect(problemsOf(priya.see().model).filter((entry) => entry.level === 'error')).toEqual([])
})

test('#294 A1 an outcome leads to a step that another person removes: the page says which one', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await Promise.all([
    dana.change('steps/remove', (model) => removeStep(model, 'finance')),
    priya.change('step:manager/way', (model) => {
      const step = stepOf(model, 'manager')
      if (step !== undefined) setOutcomeWay(step, 'approve', 'step:finance')
    }),
  ])
  await settle()
  const words = '“Approve” in Manager leads to a step that is not there'
  expect(priya.see().save).toMatchObject({ state: 'refused', reason: `Not saved: ${words}` })
  expect(priya.see().notice?.words).toContain(`Dana Ruiz removed Finance. ${words}`)
  expect(stepOf(dana.see().model, 'manager')?.transitions, 'Dana keeps a valid form').toEqual({})
  await priya.act((builder) => builder.undo())
  await settle()
  expect(priya.see().save).toMatchObject({ state: 'saved', reason: '' })
})

test('#294 an undo of what another person built on says what it breaks', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await dana.change('add', (model) => {
    stepOf(model, 'request')?.fields.push({
      key: 'days',
      label: 'Days',
      control: 'number',
      options: '',
      required: false,
      section: '',
    })
  })
  await settle()
  await priya.change('step:finance/skip', (model) => {
    const step = stepOf(model, 'finance')
    if (step !== undefined) step.skipWhen = conditionOf({ '<': [{ var: 'days' }, 2] })
  })
  await settle()
  await dana.act((builder) => builder.undo())
  expect(dana.see().notice?.words).toBe(
    'A condition of Finance reads a field that does not exist: days'
  )
  // A change of the same field by another person keeps it, and says so.
  await dana.act((builder) => builder.redo())
  await settle()
  await priya.label('days', 'Working days')
  await settle()
  await dana.act((builder) => builder.undo())
  expect(dana.see().notice?.words).toBe('Working days stays as it is: someone changed it after you')
})

test('#294 I15 a minute without a connection loses nothing, and the page counts what waits', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  desk.down.add('priya')
  await dana.label('cost', 'Price')
  await settle()
  speaker.run('priya', () => desk.live.get('priya')?.onMode('offline'))
  speaker.run('priya', () => desk.live.get('priya')?.onMode('polling'))
  await settle()
  expect(priya.see().save.words, 'nothing of hers waits').toBe(
    'Offline. All your changes are saved'
  )
  await priya.label('city', 'Town')
  await settle(60_000)
  expect(priya.see().save.words).toBe('Offline. 1 change is not saved on the server')
  desk.down.delete('priya')
  await settle(5000)
  expect(priya.see().save.state).toBe('saved')
  expect([saved(CITY), saved('/steps/request/fields/cost/label')]).toEqual(['Town', 'Price'])
  expect(dana.see().definition).toEqual(priya.see().definition)
})

test('#294 A4 DF-5 a person who may not build any more reads so, and what they typed waits', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  desk.right.priya = 'none'
  await priya.label('city', 'Town')
  await settle()
  const reason =
    'Not saved: you no longer have the access that this change needs. It is kept on this device.'
  expect(priya.see().save).toMatchObject({ state: 'refused', words: 'Not saved', reason })
  // The page of a person without access is not offline, also when others go on.
  await dana.label('cost', 'Price')
  await settle(10_000)
  expect(priya.see().save).toMatchObject({ state: 'refused', reason })
  await priya.act((builder) => builder.undo())
  await settle(10_000)
  expect(priya.see().save).toMatchObject({
    state: 'refused',
    words: 'No access',
    reason: 'You no longer have access to this form.',
  })
  await priya.act((builder) => builder.redo())
  desk.right.priya = 'build'
  tell('config.grant.changed@1')
  await settle()
  expect(priya.see().save).toMatchObject({ state: 'saved', reason: '' })
  expect([saved(CITY), saved('/steps/request/fields/cost/label')]).toEqual(['Town', 'Price'])
})

test('#294 DF-2 a publication while another person types takes nothing from them', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await priya.label('city', 'Tow')
  await dana.act((builder) => builder.flush())
  desk.version = 2
  tell('config.definition.published@1')
  await priya.label('city', 'Town')
  await settle()
  expect(priya.see().save.state).toBe('saved')
  expect(saved(CITY)).toBe('Town')
  expect(dana.see().definition).toEqual(priya.see().definition)
})

test('#294 DF-3 two people who add a step at the same time get two steps, and a name gives each its key', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await Promise.all([
    dana.change('add', (model) => addStepAt(model, 2, 'Approval', 'a1b2c3')),
    priya.change('add', (model) => addStepAt(model, 2, 'Approval', 'd4e5f6')),
  ])
  await settle()
  const names = (seat: Seat): readonly string[] => seat.see().model.steps.map(stepName)
  expect(names(dana)).toEqual(['Request', 'Manager', 'Approval', 'Approval', 'Finance'])
  expect(names(priya)).toEqual(names(dana))
  await dana.change('step:step_a1b2c3/name', (model) => renameStep(model, 'step_a1b2c3', 'Legal'))
  await priya.change('name', (model) => renameStep(model, 'step_d4e5f6', 'HR check'))
  await settle()
  expect([...dana.see().model.steps.map((step) => step.key)].sort()).toEqual([
    'finance',
    'hr_check',
    'legal',
    'manager',
    'request',
  ])
  expect(names(priya)).toEqual(expect.arrayContaining(['Legal', 'HR check']))
  // From the page of the fields it is the same.
  await Promise.all([
    dana.change('add', (model) => addStep(model, 1, '0a0a0a')),
    priya.change('add', (model) => addStep(model, 1, '0b0b0b')),
  ])
  await settle()
  expect(names(dana).filter((name) => name === 'Step 6')).toHaveLength(2)
  expect(priya.see().conflicts).toEqual([])
})

test('#294 RT-2 each person sees which control the other is in, and what they just changed', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await priya.act((builder) => builder.select('request', ['city']))
  await priya.act((builder) => builder.at('step:request/field:city/Help text'))
  const [other] = dana.see().people
  expect(whereWords(dana.see().model, other?.where ?? '')).toBe('City, Help text')
  await priya.act((builder) => builder.at('flow/Undo period'))
  expect(whereWords(dana.see().model, dana.see().people[0]?.where ?? '')).toBe(
    'Form settings, Undo period'
  )
  await priya.act((builder) => builder.at())
  expect(whereWords(dana.see().model, dana.see().people[0]?.where ?? '')).toBe('City')

  await priya.change('step:finance/who', (model) => {
    const step = stepOf(model, 'finance')
    if (step === undefined) return
    step.targets = ['user:kim']
    step.deadlineMinutes = '1440'
  })
  await settle()
  const recent = dana.see().recent.get('step:finance')
  if (recent === undefined) throw new Error('nothing is marked')
  expect(changedWords(recent)).toBe('Priya Shah changed Assignees, Due time')
  expect(changedWords(recent, 'Finance')).toBe('Priya Shah changed Finance: Assignees, Due time')
  await priya.change('settings/undoHours', (model) => {
    model.undoHours = '48'
  })
  await settle()
  expect(dana.see().recent.get('flow')).toEqual({ who: 'Priya Shah', what: 'Undo period' })
  await settle(10_000)
  expect(dana.see().recent.size, 'a mark fades').toBe(0)
})

test('#294 A1 what another person removes is named; a new key or another section is no removal', async () => {
  const dana = await sit('dana')
  const priya = await sit('priya')
  await priya.change('rename', (model) => {
    renameEverywhere(model, 'cost', 'total')
  })
  await settle()
  expect(dana.see().notice).toBeUndefined()
  await priya.change('sections', (model) => {
    const step = stepOf(model, 'request')
    if (step !== undefined) addSection(step)
  })
  await settle()
  expect(dana.see().notice).toBeUndefined()
  await priya.change('remove', (model) => dropField(model, 'request', 'city'))
  await settle()
  expect(dana.see().notice?.words).toBe('Priya Shah removed City')
})

test('#294 AS-7 WF-6 a field that one person adds to a step that several now decide is one they read', async () => {
  for (const kind of ['parts', 'all'] as const) {
    const dana = await sit('dana')
    const priya = await sit('priya')
    await Promise.all([
      dana.change('step:finance/who', (model) => {
        const step = stepOf(model, 'finance')
        if (step === undefined) return
        if (kind === 'all') step.completion = 'all'
        else divideStep(step)
        for (const part of step.parts) part.targets = ['user:kim']
      }),
      priya.change('add', (model) => {
        const key = addField(model, 'finance', 'text', 'a1b2c3')
        editField(model, key, (field) => {
          field.label = 'Reason'
        })
      }),
    ])
    await settle()
    expect(priya.see().save).toMatchObject({ state: 'saved', reason: '' })
    const step = stepOf(dana.see().model, 'finance')
    expect(step?.fields.map((field) => field.label)).toEqual(['Reason'])
    expect(kind === 'all' ? step?.completion : step?.parts.length).toBe(kind === 'all' ? 'all' : 2)
    await dana.act((builder) => builder.undo())
    await priya.act((builder) => builder.undo())
    await settle()
    for (const store of open.splice(0)) store.close()
    await settle()
  }
})

test('#294 WF-6 an undo after the save takes the parts of a step back', async () => {
  const dana = await sit('dana')
  const start = dana.see().model
  await dana.change('step:finance/who', (model) => {
    const step = stepOf(model, 'finance')
    if (step === undefined) return
    divideStep(step)
    for (const part of step.parts) part.targets = ['user:kim']
  })
  await settle()
  await dana.act((builder) => builder.undo())
  await settle()
  expect(dana.see().notice, 'nobody else was here').toBeUndefined()
  expect(stepOf(dana.see().model, 'finance')).toEqual(stepOf(start, 'finance'))
  expect(saved('/steps/finance/targets')).toEqual([{ user: 'lee' }])
})
