import { expect, test } from 'vitest'
import { absencesOf, awayAt } from '../../engine/absence.js'
import { authorize } from '../../engine/authorize.js'
import { connectorsOf } from '../../engine/connector.js'
import { CONTROL_TYPES, fieldsOf, parse, RULE_EFFECTS, serialize } from '../../engine/definition.js'
import { publishedByHash } from '../../engine/flow.js'
import { grantsOf } from '../../engine/grants.js'
import { partStates } from '../../engine/group.js'
import { instanceOf, type ProjectedInstance, readInstance } from '../../engine/instances.js'
import { notificationsOf } from '../../engine/notifications.js'
import { outboxOfEvent } from '../../engine/outbox.js'
import { decidedFor } from '../../engine/period.js'
import { TASK_PREPARED } from '../../engine/prepare.js'
import { waitsByName } from '../../engine/standing.js'
import { status } from '../../engine/status.js'
import { transitionWarnings } from '../../engine/transitions.js'
import { typeOfFile } from '../filetypes.js'
import { CHANGED, DEMO_AGENTS } from './agents.js'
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
  // What an agent prepares names an outcome too, and it decides nothing.
  const log = replay().log.filter((event) => event.type !== TASK_PREPARED)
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
}, 30_000)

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

/** How many offices each purchase at that step still waits for. */
function officesWaited({ log, instances }: Replay): readonly number[] {
  return instances.flatMap(({ id, step }) => {
    const round = instanceOf(log, id)?.rounds?.specialist_review
    if (round === undefined || step !== 'specialist_review') return []
    return [partStates(round).filter(({ state }) => state === 'waiting').length]
  })
}

test('#317 #295 DE-4 before and on a weekend one purchase waits for several offices and one for the last', () => {
  // A Friday, a Saturday and a Sunday.
  for (const day of [2, 3, 4]) {
    const waited = officesWaited(replay({ now: NOW + day * 86_400_000, seed: `offices ${day}` }))
    expect(waited, `day ${day}`).toContain(1)
    expect(Math.max(...waited), `day ${day}`).toBeGreaterThanOrEqual(2)
  }
}, 60_000)

test('#317 S20 WF-6 several offices check a large purchase at the same time, in every state', () => {
  const { log, instances } = replay()
  const step = 'specialist_review'
  const states = instances.flatMap(({ id }) => {
    const round = instanceOf(log, id)?.rounds?.[step]
    return round === undefined ? [] : [{ id, round, parts: partStates(round) }]
  })
  const open = states.filter(({ id }) =>
    instances.some((one) => one.id === id && one.step === step)
  )
  const waiting = open.map(({ parts }) => parts.filter(({ state }) => state === 'waiting').length)
  // One request that waits for every office, and one that waits for the last of them.
  expect(waiting).toContain(1)
  expect(Math.max(...waiting)).toBeGreaterThanOrEqual(2)
  expect(open.some(({ parts }) => parts.some(({ state }) => state === 'approved'))).toBe(true)
  const decided = log.filter((event) => event.payload.step === step && 'part' in event.payload)
  const outcomes = new Set(decided.map((event) => event.payload.outcome))
  expect([...outcomes].sort()).toEqual(expect.arrayContaining(['approve', 'reject']))
  expect(
    log.some(({ type, payload }) => type === 'step.sent-back@1' && payload.from === step)
  ).toBe(true)
  // Most purchases need some of the offices, and a small one needs none.
  const applying = states.map(
    ({ parts }) => parts.filter((part) => part.state !== 'skipped').length
  )
  expect(new Set(applying)).toEqual(new Set([1, 2, 3]))
  const passed = log.filter((event) => (event.payload.skipped as unknown[] | undefined)?.length)
  expect(JSON.stringify(passed.map((event) => event.payload.skipped))).toContain(step)
})

test('#295 no two submissions say the same thing, and nobody names the request inside it', () => {
  const { log, instances } = replay()
  const values = log
    .filter((event) => event.type === 'instance.started@1')
    .map((event) => JSON.stringify(event.payload.values))
  expect(new Set(values).size).toBe(values.length)
  for (const { id } of instances) {
    const instance = instanceOf(log, id)
    const definition = publishedByHash(log, instance?.definitionVersion ?? '')?.definition
    const [, key = ''] = /\{(\w+)\}/.exec(definition?.title ?? '') ?? []
    const subject = instance?.values?.[key]
    expect(subject, id).toEqual(expect.any(String))
    for (const { payload } of log) {
      if (payload.instanceId !== id) continue
      for (const text of [payload.comment, payload.reason, payload.why, payload.text]) {
        if (typeof text !== 'string') continue
        expect(text.toLowerCase()).not.toContain(String(subject).toLowerCase())
        expect(text).not.toMatch(/[{}]|\bdemo\b/)
      }
    }
  }
  const approved = log.filter(
    ({ type, payload }) =>
      ['step.completed@1', 'step.decided@1'].includes(type) && payload.outcome === 'approve'
  )
  const silent = approved.filter(({ payload }) => payload.comment === undefined).length
  expect(silent / approved.length).toBeGreaterThan(0.45)
  expect(silent / approved.length).toBeLessThan(0.65)
}, 30_000)

test('DE-4 the first person starts with a purchase, and what is late waits at few steps', () => {
  for (let day = 0; day < 7; day += 1) {
    const now = NOW + day * 86_400_000
    const { log, instances, pending } = replay({ now, seed: `first ${day}` })
    const open = instances
      .filter((item) => item.state === 'open')
      .map((item) => instanceOf(log, item.id))
    const due = (id: string | undefined): number =>
      pending.find((timer) => timer.kind === 'escalation' && timer.instanceId === id)?.fireAt ??
      (instances.find((item) => item.id === id)?.overdue ? 0 : Number.MAX_SAFE_INTEGER)
    const [first] = open
      .flatMap((item) => (item === undefined ? [] : [item]))
      .filter(
        (item) =>
          item.holder === users.diane ||
          (item.holder === undefined &&
            item.assignees.some(
              (entry) => entry.step === item.currentStep && entry.members.includes(users.diane)
            ))
      )
      .sort((a, b) => due(a.instanceId) - due(b.instanceId))
    // From Wednesday to Sunday the deadline of a Monday or a Tuesday is the next one.
    if (day < 5) {
      expect(first?.values?.title, `day ${day}`).toBe('24 student workstations for Whitlock 140')
      expect(due(first?.instanceId), `day ${day}`).toBeGreaterThan(now)
    }

    const late = new Map<string, number>()
    for (const { flow, step, overdue } of instances) {
      if (overdue) late.set(`${flow} ${step}`, (late.get(`${flow} ${step}`) ?? 0) + 1)
    }
    const [[worst, count] = []] = [...late].sort((a, b) => b[1] - a[1])
    expect(worst, `day ${day}`).toBe('purchase-requisition procurement_review')
    expect(count, `day ${day}`).toBeGreaterThanOrEqual(3)
  }
}, 60_000)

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

test('S19 DE-4 the agents of the demo prepared about ten decisions, and people decided on some of them', () => {
  const { log, instances, agents } = replay()
  expect(agents).toHaveLength(DEMO_AGENTS.length)
  const seen = DEMO_AGENTS.flatMap(({ person }) =>
    instances
      .filter((item) => item.state === 'open')
      .flatMap((item) => {
        const instance = instanceOf(log, item.id)
        const definition = instance && publishedByHash(log, instance.definitionVersion)?.definition
        if (instance === undefined || definition === undefined) return []
        const context = { flow: instance.flow, definition, log, grants: [] }
        return (readInstance(users[person], instance, context)?.prepared ?? []).filter(
          ({ forPerson }) => forPerson === users[person]
        )
      })
  )
  expect(seen.length).toBeGreaterThanOrEqual(8)
  expect(seen.length).toBeLessThanOrEqual(13)
  expect(seen.filter(({ outdated }) => outdated)).toMatchObject([{ changedFields: ['expires_on'] }])
  for (const { because, comment } of seen) {
    expect(because.length).toBeGreaterThan(1)
    expect(comment).toBeDefined()
  }
  // One is for a part of a step, and the people of the other parts do not read it (WF-6).
  const forPart = seen.filter(({ part }) => part !== undefined)
  expect(forPart.length).toBeGreaterThan(0)
  expect(new Set(forPart.map(({ part }) => part))).toEqual(new Set(['information_security']))
  // What a person decided after an agent prepared it: most as it was, two of them changed.
  const uses = log.flatMap(({ payload }) =>
    payload.prepared === undefined ? [] : [(payload.prepared as { changed: boolean }).changed]
  )
  expect(uses.length).toBeGreaterThan(CHANGED.size)
  expect(uses.filter((changed) => changed).length).toBeGreaterThanOrEqual(CHANGED.size)
})

test('#318 AS-8 one person is away now, one was, and one will be, with decisions made for the second', () => {
  for (const now of [NOW, Date.UTC(2026, 11, 25, 10), Date.UTC(2027, 5, 5, 9)]) {
    const { log, instances } = replay(now === NOW ? undefined : { now })
    const absences = absencesOf(log)
    const [past, current, coming] = absences
    expect(absences.map(({ person }) => person)).toEqual(['u-diane', 'u-eleanor', 'u-helen'])
    expect(past?.until).toBeLessThan(now)
    expect(awayAt(log, now)).toEqual([current])
    expect(coming?.from).toBeGreaterThan(now)
    const done = decidedFor(log, 'u-diane', past?.from ?? 0, past?.until ?? 0)
    expect(done.length, new Date(now).toISOString()).toBeGreaterThan(0)
    expect(done.every(({ actor }) => actor === 'u-eleanor')).toBe(true)
    // What waits for the one who is away is in the inbox of a person that a visitor starts as.
    const waiting = instances
      .filter(({ state }) => state === 'open')
      .filter(({ id }) => waitsByName(instanceOf(log, id) as ProjectedInstance, 'u-eleanor'))
    expect(waiting.length).toBeGreaterThan(0)
    // The worker has told of both ends, so it finds nothing of the past to do.
    expect(log.filter(({ type }) => type.startsWith('absence.')).map(({ type }) => type)).toEqual([
      'absence.started@1',
      'absence.ended@1',
      'absence.started@1',
    ])
  }
}, 60_000)

test('S19 S21 AG-4 AS-8 the agent of a stand-in prepared for the one who is away: one open, one decided', () => {
  for (const now of [NOW, Date.UTC(2026, 11, 25, 10), Date.UTC(2027, 5, 5, 9)]) {
    const { log, instances } = replay(now === NOW ? undefined : { now })
    const inPlace = log.filter(
      ({ type, payload }) => type === TASK_PREPARED && payload.standsFor === 'u-eleanor'
    )
    expect(inPlace.every(({ actor, via }) => actor === 'u-diane' && via !== undefined)).toBe(true)
    const open = new Set(instances.filter(({ state }) => state === 'open').map(({ id }) => id))
    expect(inPlace.some(({ payload }) => open.has(String(payload.instanceId)))).toBe(true)
    const uses = log.filter(
      ({ payload }) => payload.prepared !== undefined && payload.standsFor === 'u-eleanor'
    )
    expect(uses, new Date(now).toISOString()).toHaveLength(1)
    expect(uses[0]).toMatchObject({ actor: 'u-diane', type: 'step.completed@1' })
  }
}, 60_000)

test('#295 AS-8 AG-4 over a weekend too somebody decided in the place of another with what an agent prepared', () => {
  for (const day of [2, 3, 4]) {
    const { log } = replay({ now: Date.UTC(2027, 0, day, 15, 30), seed: `s${day}` })
    const uses = log.filter(
      ({ payload }) => payload.prepared !== undefined && payload.standsFor === 'u-eleanor'
    )
    expect(uses.length, `January ${day}`).toBeGreaterThanOrEqual(1)
    expect(new Set(uses.map(({ actor }) => actor))).toEqual(new Set(['u-diane']))
  }
}, 60_000)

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

test('#316 DE-4 nothing of the demo stands after the moment of the seed, at any hour and in any time zone', () => {
  const zone = process.env.TZ
  try {
    for (const [turn, name] of ['UTC', 'America/New_York', 'Asia/Tokyo'].entries()) {
      process.env.TZ = name
      // Each hour of a day over the days of a week, and a weekend among them.
      for (let hour = turn; hour < 24; hour += 3) {
        const day = 7 + (hour % 7)
        const now = new Date(2027, 2, day, hour, 40, 10).getTime()
        const when = `${name} ${new Date(now)}`
        const { log, files, agents, pending } = replay({ now, seed: `${name} ${hour}` })
        expect(new Date(now).getHours(), when).toBe(hour)
        expect(
          log.filter(({ at }) => at > now).map(({ type, at }) => [type, new Date(at).toString()]),
          when
        ).toEqual([])
        expect(files.filter(({ at }) => at > now)).toEqual([])
        expect(agents.filter(({ lastUsedAt }) => lastUsedAt > now)).toEqual([])
        // What is due by now went out already, so the worker does not send it as news.
        expect(pending.filter(({ fireAt }) => fireAt <= now)).toEqual([])
      }
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
}, 120_000)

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

test('DE-4 a list reads as an ordinary week, on every day that the demo is seeded', () => {
  for (let day = 0; day < 7; day += 1) {
    const now = NOW + day * 86_400_000
    const { log, instances, news, pending } = replay({ now, seed: `list ${day}` })
    const own = new Map(instances.map((item) => [item.id, instanceOf(log, item.id)]))
    const open = instances.filter((item) => item.state === 'open')
    const share = open.filter((item) => item.overdue).length / open.length
    expect(share, `late on day ${day}`).toBeGreaterThanOrEqual(0.07)
    expect(share, `late on day ${day}`).toBeLessThanOrEqual(0.16)

    const sentBack = new Set<string>()
    for (const { type, payload } of log) {
      const id = String(payload.instanceId)
      if (type === 'step.sent-back@1') sentBack.add(id)
      else if (type === 'step.completed@1' || type === 'step.claimed@1') sentBack.delete(id)
    }
    const status = ({ id, holder, unroutable }: (typeof open)[number]): string =>
      unroutable
        ? 'no assignee'
        : sentBack.has(id)
          ? 'returned'
          : holder === undefined
            ? 'waiting'
            : 'in review'
    const counts = new Map<string, number>()
    // As a list of the administrator, without what went back to the person who asked.
    for (const item of open.slice(-50)) {
      counts.set(status(item), (counts.get(status(item)) ?? 0) + 1)
    }
    expect(Math.max(...counts.values()), `one status on day ${day}`).toBeLessThanOrEqual(25)
    expect(new Set(open.map(status)).size).toBe(4)

    // Something happened today, and something is due today and tomorrow.
    const dayOf = (time: number): string => new Date(time).toDateString()
    expect(log.some((event) => event.actor && dayOf(event.at) === dayOf(now))).toBe(true)
    const due = pending.filter((timer) => timer.kind === 'escalation').map((timer) => timer.fireAt)
    expect(due.filter((time) => dayOf(time) === dayOf(now)).length).toBeGreaterThanOrEqual(2)
    expect(
      due.filter((time) => dayOf(time) === dayOf(now + 86_400_000)).length
    ).toBeGreaterThanOrEqual(2)

    for (const { key } of MAIN_PEOPLE) {
      const id = users[key]
      const load = open.filter((item) => {
        const instance = own.get(item.id)
        return (
          instance?.holder === id ||
          (instance?.holder === undefined &&
            instance?.assignees.some(
              (entry) => entry.step === instance.currentStep && entry.members.includes(id)
            ))
        )
      })
      expect(load.length, `${key} on day ${day}`).toBeGreaterThanOrEqual(3)
      expect(load.length, `${key} on day ${day}`).toBeLessThanOrEqual(16)
      const unread = unreadOf(log, id, news)
      expect(unread, `news of ${key} on day ${day}`).toBeGreaterThanOrEqual(3)
      expect(unread, `news of ${key} on day ${day}`).toBeLessThanOrEqual(9)
    }
  }
}, 60_000)

/** How many notifications a person finds unread. */
function unreadOf(log: Replay['log'], person: string, news: Replay['news']): number {
  const mark = news.find((entry) => entry.person === person)
  const through = log.find((event) => event.operationId === mark?.through)?.seq ?? 0
  const starters = new Map<string, string>()
  return log.reduce((count, event) => {
    const { instanceId } = event.payload
    if (event.type === 'instance.started@1' && event.actor !== undefined) {
      starters.set(String(instanceId), event.actor)
    }
    const told = notificationsOf(event, {
      starterOf: (id) => starters.get(id),
      instanceAt: (seq) => log[seq - 1]?.payload.instanceId as string | undefined,
    })
    const mine = told.filter((one) => one.to === person && !mark?.read.includes(one.id))
    return event.seq > through ? count + mine.length : count
  }, 0)
}

test('VT-10 DF-1 the name of a request, a form and a step fits a column of a list', () => {
  const { log, flows, instances } = replay()
  for (const flow of flows) expect(flow.title.length, flow.title).toBeLessThanOrEqual(22)
  for (const item of instances) {
    const instance = instanceOf(log, item.id)
    const definition = publishedByHash(log, instance?.definitionVersion ?? '')?.definition
    if (instance === undefined || definition === undefined) throw new Error('lost an instance')
    for (const step of definition.steps) {
      expect(step.label?.length, step.label).toBeLessThanOrEqual(22)
      for (const { control, label, currency } of fieldsOf(step)) {
        if (control === 'money') expect(currency, label).toBe('USD')
        if (control !== 'static') expect(label, 'a label is a noun phrase').not.toMatch(/[?.]$/)
      }
    }
    const subject = (definition.title ?? '').replace(/\{(\w+)\}/g, (_, key: string) =>
      String(instance.values?.[key])
    )
    expect(subject.length, subject).toBeLessThanOrEqual(60)
  }
})

test('DF-2 AC-2 SE-6 the last month has a new route, a right that moved, a draft and a second call', () => {
  const { log, grants } = replay()
  const recent = log.filter((event) => event.at > NOW - 31 * 86_400_000)
  const published = recent.filter((event) => event.type === 'config.definition.published@1')
  expect(published.map((event) => event.payload.slug)).toEqual(['vendor-onboarding'])
  const drafts = recent.filter((event) => event.type === 'config.definition.changed@1')
  expect(drafts.at(-1)?.payload.flow).toBe('travel-authorization')
  const rights = recent.filter((event) => event.type === 'config.grant.changed@1')
  expect(rights.map((event) => event.payload.change ?? 'granted').sort()).toEqual([
    'granted',
    'granted',
    'revoked',
  ])
  expect(grantsOf(log)).toEqual(expect.arrayContaining([...grants]))
  const step = 'flow:vendor-onboarding/step:procurement_approval'
  const held = (person: string) => grants.filter((grant) => grant.principal === person)
  expect(authorize(held('procurement'), 'step.outcome:approve', step)).toBe(false)
  expect(authorize(held(users.angela), 'step.outcome:approve', step)).toBe(true)

  const calls = log.filter((event) => event.type === 'connector.called@1')
  const slow = calls.filter((event) => event.payload.outcome !== 'sent')
  expect(slow).toHaveLength(1)
  expect(
    calls
      .filter((event) => event.payload.instanceId === slow[0]?.payload.instanceId)
      .map((event) => event.payload.outcome)
  ).toEqual(['timeout', 'sent'])
})

test('FM-1 ADR 0031 a file of the demo is what its name says', () => {
  const { files } = replay()
  for (const { file, bytes } of files) {
    expect(typeOfFile(file.name, bytes), file.name).toEqual({ type: file.type })
  }
  expect(new Set(files.map(({ file }) => file.type))).toEqual(
    new Set(['application/pdf', 'image/png'])
  )
  expect(files.some(({ file }) => file.name.endsWith('-agenda.pdf'))).toBe(true)
})

test('#294 DF-1 the platform administrator may build a form that does not exist yet', () => {
  const { grants } = replay()
  const held = grants.filter((grant) => grant.principal === cast.user(STEWARD))
  expect(authorize(held, 'flow.build', 'flow:a-new-form')).toBe(true)
  expect(authorize(held, 'instance.read', 'flow:a-new-form')).toBe(true)
})
