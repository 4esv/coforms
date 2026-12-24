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
import { STORIES } from './history.js'
import { addressOf, type Cast, GROUPS, PEOPLE, type PersonKey, STEWARD, TEAMS } from './people.js'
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
const groups = { staff: 'g-staff', committee: 'g-committee' }
const cast: Cast = {
  user: (key) => users[key],
  team: (key) => key,
  group: (key) => groups[key],
}

/** A Wednesday afternoon. */
const NOW = Date.UTC(2027, 2, 10, 15, 30)

function replay(options: Partial<ReplayInput> = {}): Replay {
  return replayHistory({ users, addresses, groups, seed: 'test', now: NOW, ...options })
}

test('#295 DE-4 every person has a manager in the museum, except the director', () => {
  const seen = new Set<string>()
  for (const person of PEOPLE) {
    if (person.key === 'ingrid') expect(person.manager).toBeUndefined()
    else expect(seen, `${person.key} comes after the manager`).toContain(person.manager)
    seen.add(person.key)
    expect(addressOf(person)).toMatch(/^[a-z.]+@example\.org$/)
  }
  expect(Object.keys(TEAMS)).toHaveLength(4)
  expect(Object.keys(GROUPS)).toHaveLength(2)
})

test('#295 DF-1 I9 every definition parses and survives the canonical round trip', () => {
  for (const flow of Object.values<DemoFlow>(FLOWS)) {
    for (const make of [flow.definition, flow.earlier ?? flow.definition]) {
      const text = serialize(make(cast))
      const definition = parse(text)
      expect(serialize(definition), flow.key).toBe(text)
      expect(definition.steps.length, flow.key).toBeGreaterThan(0)
      expect(definition.steps.length, flow.key).toBeLessThanOrEqual(5)
      for (const step of definition.steps) {
        for (const field of fieldsOf(step)) {
          expect(field.label, `${flow.key} ${step.key} ${field.key} has a label`).toBeTruthy()
        }
      }
    }
  }
})

test('#295 FM-1 FM-2 the flows use all sixteen controls and all but one rule effect', () => {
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
    for (const make of [flow.definition, flow.earlier ?? flow.definition]) {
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
  expect(rejected.map((event) => event.payload.step)).toContain('manager')
  const passed = log.filter((event) => event.payload.outcome === 'ask_director')
  expect(passed.map((event) => event.payload.currentStep)).toEqual(['director'])
})

test('#295 DE-4 the history has every state that a person can meet', () => {
  const { instances, log } = replay()
  expect(instances).toHaveLength(STORIES.length)
  expect(STORIES.length).toBeGreaterThanOrEqual(45)
  const count = (state: string): number =>
    instances.filter((instance) => instance.state === state).length
  expect(count('done')).toBeGreaterThanOrEqual(20)
  expect(count('open')).toBeGreaterThanOrEqual(14)
  expect(count('draft')).toBe(2)
  expect(count('withdrawn')).toBe(1)
  expect(count('cancelled')).toBe(2)
  const open = instances.filter((instance) => instance.state === 'open')
  expect(open.filter((instance) => instance.unroutable)).toHaveLength(1)
  expect(open.filter((instance) => instance.overdue).length).toBeGreaterThanOrEqual(4)
  expect(open.filter((instance) => instance.overdue).length).toBeLessThan(open.length)
  expect(open.filter((instance) => instance.holder !== undefined).length).toBeGreaterThanOrEqual(5)

  // Every step after the first has somebody's work waiting in at least one flow.
  const waiting = new Set(open.map((instance) => `${instance.flow} ${instance.step}`))
  expect(waiting).toEqual(
    new Set([
      'travel-request manager',
      'travel-request finance',
      'leave-request cover',
      'leave-request manager',
      'equipment-loan issue',
      'equipment-loan return',
      'exhibit-proposal safety',
      'exhibit-proposal committee',
      'purchase-over-250 manager',
      'purchase-over-250 finance',
      'purchase-over-250 director',
      'incident-report investigation',
      'incident-report director',
    ])
  )
  const types = new Map<string, number>()
  for (const event of log) types.set(event.type, (types.get(event.type) ?? 0) + 1)
  const atLeast = (type: string, least: number): void =>
    expect(types.get(type) ?? 0, type).toBeGreaterThanOrEqual(least)
  atLeast('step.sent-back@1', 6)
  atLeast('step.taken-over@1', 2)
  atLeast('event.undone@1', 1)
  atLeast('instance.undone@1', 1)
  atLeast('task.released@1', 1)
  atLeast('task.reassigned@1', 1)
  atLeast('timer.fired@1', 10)
  const outcomes = log.filter((event) => event.payload.outcome === 'reject')
  expect(outcomes.length).toBeGreaterThanOrEqual(4)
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

test('#295 I6 the same seed and time give the same operations, another seed does not', () => {
  expect(replay().operations).toEqual(replay().operations)
  expect(replay({ seed: 'other' }).operations[0].id).not.toBe(replay().operations[0].id)
})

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
  const item = instances.find((entry) => entry.step === 'committee')
  const instance = instanceOf(log, item?.id ?? '')
  if (instance === undefined) throw new Error('nothing waits for the committee')
  const definition = publishedByHash(log, instance.definitionVersion)?.definition
  if (definition === undefined) throw new Error('the log lost a definition')
  const context = { flow: instance.flow, definition, log, grants }
  const view = readInstance(users.hana, instance, context)
  expect(view?.values).toMatchObject({
    build_cost: expect.any(Number),
    fund: expect.any(String),
    plan_fit: expect.any(String),
  })
})

test('#295 SE-2 every message of the history goes to a person of the museum', () => {
  const people = new Set(Object.values(users))
  const { log, instances } = replay()
  const lost = instances.find((instance) => instance.unroutable)?.id
  for (const event of log) {
    // A reminder of a task that nobody has names nobody; the owner got the alert (I10).
    if (event.type === 'timer.fired@1' && event.payload.instanceId === lost) continue
    for (const entry of outboxOfEvent(event)) {
      if (entry.operation.startsWith('connector:')) continue
      expect(people, `${event.type} ${entry.operation}`).toContain(entry.payload.to)
    }
  }
})

test('SE-7 an approved trip and an approved purchase are told to a system that does not exist', () => {
  const { log } = replay()
  const configured = connectorsOf(log)
  expect([...configured.keys()].sort()).toEqual(['accounting', 'chat'])
  for (const connector of configured.values())
    expect(connector.kind === 'http' && new URL(connector.url).hostname).toMatch(/\.example$/)
  const calls = log
    .flatMap((event) => outboxOfEvent(event))
    .filter((entry) => entry.operation.startsWith('connector:'))
  expect(new Set(calls.map((entry) => entry.operation))).toEqual(
    new Set(['connector:accounting.book-purchase', 'connector:chat.message'])
  )
  const said = calls.find((entry) => entry.operation === 'connector:chat.message')
  expect(JSON.stringify(said?.payload.params)).toMatch(
    /Trip to \S.* is approved\. No\. \w+\\ncoforms:\/\?flow=travel-request&instance=/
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
  expect(signed.filter((entry) => entry.state === 'done valid').length).toBeGreaterThanOrEqual(5)
  expect(new Set(signed.map((entry) => entry.method))).toEqual(new Set(['typed', 'drawn']))
  const changed = signed.filter((entry) => entry.state === 'open changed')
  expect(changed).toHaveLength(1)
  expect(changed[0]).toMatchObject({ flow: 'exhibit-proposal', step: 'safety', signer: users.kofi })
  // The new submit starts the later steps over, so what Kofi wrote there is gone as well (FM-3).
  expect(changed[0]?.changed.map((field) => field.key)).toEqual([
    'floor_area',
    'hazards',
    'sketch',
    'safety_controls',
  ])
})

test('#294 DF-1 the office manager may build a form that does not exist yet', () => {
  const { grants } = replay()
  const held = grants.filter((grant) => grant.principal === cast.user(STEWARD))
  expect(authorize(held, 'flow.build', 'flow:a-new-form')).toBe(true)
  expect(authorize(held, 'instance.read', 'flow:a-new-form')).toBe(true)
})
