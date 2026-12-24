import { expect, test } from 'vitest'
import { authorize } from '../../engine/authorize.js'
import { connectorsOf } from '../../engine/connector.js'
import { CONTROL_TYPES, fieldsOf, parse, RULE_EFFECTS, serialize } from '../../engine/definition.js'
import { publishedByHash } from '../../engine/flow.js'
import { instanceOf, readInstance } from '../../engine/instances.js'
import { outboxOfEvent } from '../../engine/outbox.js'
import { status } from '../../engine/status.js'
import { transitionWarnings } from '../../engine/transitions.js'
import { type DemoFlow, FLOWS } from './flows/index.js'
import { storiesUntil } from './history.js'
import {
  addressOf,
  type Cast,
  GROUPS,
  type GroupKey,
  MAIN_PEOPLE,
  PEOPLE,
  type PersonKey,
  STEWARD,
  TEAMS,
} from './people.js'
import { type Replay, type ReplayInput, replayHistory } from './replay.js'

// Issue #295, DE-4: the demo organization is data, so these tests read it as an
// author would check it: every definition parses, the whole history runs
// through the engine without a refusal, and the result has something of
// everything to explore.

const users = Object.fromEntries(PEOPLE.map((person) => [person.key, `u-${person.key}`])) as Record<
  PersonKey,
  string
>
const addresses = Object.fromEntries(
  PEOPLE.map((person) => [person.key, addressOf(person)])
) as Record<PersonKey, string>
const groups = Object.fromEntries(Object.keys(GROUPS).map((key) => [key, `g-${key}`])) as Record<
  GroupKey,
  string
>
const cast: Cast = {
  user: (key) => users[key],
  team: (key) => key,
  group: (key) => groups[key],
}

/** A Wednesday afternoon. */
const NOW = Date.UTC(2027, 2, 10, 15, 30)

const make = (options: Partial<ReplayInput> = {}): Replay =>
  replayHistory({ users, addresses, groups, seed: 'test', now: NOW, ...options })

let known: Replay | undefined

/** The history of the tests, made once, or one with other options. */
function replay(options?: Partial<ReplayInput>): Replay {
  if (options !== undefined) return make(options)
  known ??= make()
  return known
}

test('#295 DE-4 every person has a manager in the university, except the president', () => {
  const seen = new Set<string>()
  for (const person of PEOPLE) {
    if (person.key === 'margaret') expect(person.manager).toBeUndefined()
    else expect(seen, `${person.key} comes after the manager`).toContain(person.manager)
    seen.add(person.key)
    expect(addressOf(person)).toMatch(/^[a-z.]+@example\.org$/)
  }
  expect(PEOPLE).toHaveLength(48)
  expect(new Set(PEOPLE.map((person) => person.displayName.split(' ')[0])).size).toBe(48)
  expect(Object.keys(TEAMS)).toHaveLength(10)
  expect(Object.keys(GROUPS)).toHaveLength(4)
})

test('#295 DF-1 I9 every definition parses and survives the canonical round trip', () => {
  for (const flow of Object.values<DemoFlow>(FLOWS)) {
    for (const make of [flow.definition, flow.earlier?.definition ?? flow.definition]) {
      const text = serialize(make(cast))
      const definition = parse(text)
      expect(serialize(definition), flow.key).toBe(text)
      expect(definition.steps.length, flow.key).toBeGreaterThan(0)
      expect(definition.steps.length, flow.key).toBeLessThanOrEqual(7)
      expect(fieldsOf(definition.steps[0]).map((field) => field.key)).toContain(flow.subject)
      for (const step of definition.steps) {
        for (const field of fieldsOf(step)) {
          expect(field.label, `${flow.key} ${step.key} ${field.key} has a label`).toBeTruthy()
        }
      }
    }
  }
})

test('#295 FM-1 FM-2 the flows use all seventeen controls and all but one rule effect', () => {
  const steps = Object.values(FLOWS).flatMap(
    (flow) => parse(serialize(flow.definition(cast))).steps
  )
  const controls = new Set(steps.flatMap((step) => fieldsOf(step).map((field) => field.control)))
  expect([...CONTROL_TYPES].filter((control) => !controls.has(control))).toEqual([])
  const effects = new Set(steps.flatMap((step) => (step.rules ?? []).map((rule) => rule.effect)))
  expect([...RULE_EFFECTS].filter((effect) => !effects.has(effect))).toEqual(['lock'])
})

test('ADR 0018 WF-2 a rejection ends the submission in every flow, and says why', () => {
  for (const flow of Object.values(FLOWS)) {
    for (const make of [flow.definition, flow.earlier?.definition ?? flow.definition]) {
      expect(transitionWarnings(parse(serialize(make(cast)))), flow.key).toEqual([])
    }
  }
  const { log } = replay()
  const rejected = log.filter((event) => event.payload.outcome === 'reject')
  for (const event of rejected) {
    expect(event.payload).toMatchObject({ done: true, result: 'rejected' })
    expect(event.payload.comment).toEqual(expect.any(String))
  }
  // Some end in the middle, with a later step that nobody saw.
  expect(rejected.map((event) => event.payload.step)).toContain('department_approval')
  const passed = log.filter((event) => event.payload.outcome === 'escalate')
  expect(passed.map((event) => event.payload.currentStep)).toEqual([
    'finance_approval',
    'ciso_approval',
  ])
})

test('#295 DE-4 the history has every state that a person can meet', () => {
  const { instances, log } = replay()
  expect(instances).toHaveLength(storiesUntil(NOW).length)
  expect(instances.length).toBeGreaterThanOrEqual(370)
  const count = (state: string): number =>
    instances.filter((instance) => instance.state === state).length
  expect(count('done')).toBeGreaterThanOrEqual(230)
  expect(count('open')).toBeGreaterThanOrEqual(90)
  expect(count('draft')).toBeGreaterThanOrEqual(3)
  expect(count('withdrawn')).toBeGreaterThanOrEqual(1)
  expect(count('cancelled')).toBeGreaterThanOrEqual(1)
  const open = instances.filter((instance) => instance.state === 'open')
  expect(open.filter((instance) => instance.unroutable)).toHaveLength(1)
  expect(open.filter((instance) => instance.overdue).length).toBeGreaterThanOrEqual(12)
  expect(open.filter((instance) => instance.overdue).length).toBeLessThan(open.length * 0.45)
  expect(open.filter((instance) => instance.holder !== undefined).length).toBeGreaterThanOrEqual(15)

  // Every form has work that waits, at most of its steps.
  const waiting = new Set(open.map((instance) => `${instance.flow} ${instance.step}`))
  expect(new Set(open.map((instance) => instance.flow)).size).toBe(10)
  expect(waiting.size).toBeGreaterThanOrEqual(30)
  const types = new Map<string, number>()
  for (const event of log) types.set(event.type, (types.get(event.type) ?? 0) + 1)
  const atLeast = (type: string, least: number): void =>
    expect(types.get(type) ?? 0, type).toBeGreaterThanOrEqual(least)
  atLeast('step.sent-back@1', 25)
  atLeast('step.taken-over@1', 8)
  atLeast('event.undone@1', 1)
  atLeast('instance.undone@1', 1)
  atLeast('task.released@1', 1)
  atLeast('task.reassigned@1', 1)
  atLeast('timer.fired@1', 100)
  const outcomes = log.filter((event) => event.payload.outcome === 'reject')
  expect(outcomes.length).toBeGreaterThanOrEqual(20)
})

test('#295 no two submissions say the same thing, and every comment is its own', () => {
  const { log } = replay()
  const values = log
    .filter((event) => event.type === 'instance.started@1')
    .map((event) => JSON.stringify(event.payload.values))
  expect(new Set(values).size).toBe(values.length)
  const comments = log
    .flatMap((event) => [event.payload.comment, event.payload.reason, event.payload.why])
    .filter((text): text is string => typeof text === 'string')
  expect(new Set(comments).size).toBe(comments.length)
})

test('DE-4 each person that a visitor can start as has work of their own', () => {
  const { log, instances } = replay()
  const open = instances
    .filter((item) => item.state === 'open')
    .map((item) => instanceOf(log, item.id))
  for (const { key } of MAIN_PEOPLE) {
    const id = users[key]
    const mine = open.filter(
      (instance) =>
        instance?.holder === id ||
        (instance?.holder === undefined &&
          instance?.assignees.some(
            (entry) => entry.step === instance.currentStep && entry.members.includes(id)
          ))
    )
    expect(mine.length, key).toBeGreaterThanOrEqual(3)
  }
  const started = open.filter((instance) => instance?.starter === users.monica)
  expect(started.length).toBeGreaterThanOrEqual(10)
})

test('#295 I6 the same seed and time give the same operations, another seed does not', () => {
  expect(make().operations).toEqual(replay().operations)
  expect(replay({ seed: 'other' }).operations[0].id).not.toBe(replay().operations[0].id)
}, 30_000)

test('#295 SE-3 SE-4 no timer of the past is left for the worker, whatever the day', () => {
  for (let hours = 0; hours < 8 * 24; hours += 25) {
    const now = NOW + hours * 3_600_000
    const { log, pending, instances } = replay({ now, seed: `day ${hours}` })
    expect(pending.filter((timer) => timer.fireAt <= now)).toEqual([])
    expect(log.every((event, index) => index === 0 || event.at >= log[index - 1].at)).toBe(true)
    expect(log[log.length - 1].at).toBeLessThanOrEqual(now)
    expect(instances.filter((instance) => instance.overdue).length).toBeGreaterThanOrEqual(4)
  }
}, 60_000)

test('#295 people act on workdays between seven and seven', () => {
  for (const event of replay().log) {
    if (event.actor === undefined) continue
    const time = new Date(event.at)
    expect([0, 6], event.type).not.toContain(time.getDay())
    expect(time.getHours()).toBeGreaterThanOrEqual(7)
    expect(time.getHours()).toBeLessThan(19)
  }
})

test('#295 FM-3 each open task shows the request to the people who decide on it', () => {
  const { log, instances, grants } = replay()
  for (const item of instances) {
    if (item.state !== 'open') continue
    const instance = instanceOf(log, item.id)
    if (instance === undefined) throw new Error('the log lost an instance')
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    if (definition === undefined) throw new Error('the log lost a definition')
    const current = instance.assignees.filter((entry) => entry.step === instance.currentStep)
    const [reader] = current.flatMap((entry) => entry.members)
    if (reader === undefined) continue
    const view = readInstance(reader, instance, { flow: instance.flow, definition, log, grants })
    expect(Object.keys(view?.values ?? {}).length, `${item.flow} ${item.step}`).toBeGreaterThan(3)
    expect(status(instance, definition, log).currentStep).toBe(item.step)
  }
})

test('#295 FM-7 a later step reads what an earlier step captured', () => {
  const { log, instances, grants } = replay()
  const item = instances.find((entry) => entry.step === 'review_committee')
  const instance = instanceOf(log, item?.id ?? '')
  if (instance === undefined) throw new Error('nothing waits for the committee')
  const definition = publishedByHash(log, instance.definitionVersion)?.definition
  if (definition === undefined) throw new Error('the log lost a definition')
  const context = { flow: instance.flow, definition, log, grants }
  const view = readInstance(users.michael, instance, context)
  expect(view?.values).toMatchObject({
    value: expect.any(Number),
    legal_risk: expect.any(String),
    legal_summary: expect.any(String),
  })
})

test('#295 SE-2 every message of the history goes to a person of the university', () => {
  const people = new Set(Object.values(users))
  const { log, instances } = replay()
  const lost = instances.find((instance) => instance.unroutable)?.id
  for (const event of log) {
    // A reminder of a task that nobody has names nobody; the owner got the alert (I10).
    if (event.type === 'timer.fired@1' && event.payload.instanceId === lost) continue
    for (const entry of outboxOfEvent(event)) {
      // A call goes to a system, not to a person (SE-6).
      if (entry.operation.startsWith('connector:')) continue
      expect(people, `${event.type} ${entry.operation}`).toContain(entry.payload.to)
    }
  }
})

test('SE-7 an approved trip, an approved purchase and a new vendor are told to a system that does not exist', () => {
  const { log } = replay()
  const configured = connectorsOf(log)
  expect([...configured.keys()].sort()).toEqual(['accounting', 'chat'])
  for (const connector of configured.values())
    expect(connector.kind === 'http' && new URL(connector.url).hostname).toMatch(/\.example$/)
  const calls = log
    .flatMap((event) => outboxOfEvent(event))
    .filter((entry) => entry.operation.startsWith('connector:'))
  expect(new Set(calls.map((entry) => entry.operation))).toEqual(
    new Set([
      'connector:accounting.book-purchase',
      'connector:accounting.create-vendor',
      'connector:chat.message',
    ])
  )
  const said = calls.find((entry) => entry.operation === 'connector:chat.message')
  expect(JSON.stringify(said?.payload.params)).toMatch(
    /Trip to \S.* is approved\. REQ-\d+\\ncoforms:\/\?flow=travel-authorization&instance=/
  )
})

test('FM-8 the history has signatures that hold, and one that something changed after', () => {
  const { log, instances, grants } = replay()
  const signed = instances.flatMap((item) => {
    const instance = instanceOf(log, item.id)
    if (instance === undefined || instance.starter === undefined) return []
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    if (definition === undefined) return []
    const context = { flow: instance.flow, definition, log, grants }
    return (readInstance(instance.starter, instance, context)?.signatures ?? []).map((entry) => ({
      ...entry,
      flow: item.flow,
      state: `${item.state} ${entry.state}`,
    }))
  })
  expect(signed.filter((entry) => entry.state === 'done valid').length).toBeGreaterThanOrEqual(40)
  expect(new Set(signed.map((entry) => entry.method))).toEqual(new Set(['typed', 'drawn']))
  const changed = signed.filter((entry) => entry.state === 'open changed')
  expect(changed).toHaveLength(1)
  expect(changed[0]).toMatchObject({
    flow: 'research-proposal',
    step: 'dean_of_engineering',
    signer: users.william,
  })
  // What the later steps wrote is still there: only the request changed (FM-7).
  expect(changed[0]?.changed.map((field) => field.key)).toEqual([
    'direct_costs',
    'total',
    'budget_file',
  ])
})

test('#294 DF-1 the platform administrator may build a form that does not exist yet', () => {
  const { grants } = replay()
  const held = grants.filter((grant) => grant.principal === cast.user(STEWARD))
  expect(authorize(held, 'flow.build', 'flow:a-new-form')).toBe(true)
  expect(authorize(held, 'instance.read', 'flow:a-new-form')).toBe(true)
})
