import { expect, test } from 'vitest'
import { awayAt } from '../../engine/absence.js'
import type { Grant } from '../../engine/authorize.js'
import { boardRow } from '../../engine/board.js'
import { visibleComments } from '../../engine/comments.js'
import { type FlowDefinition, type FlowStep, fieldsOf } from '../../engine/definition.js'
import { exportedValues } from '../../engine/export.js'
import { shownFiles } from '../../engine/files.js'
import { publishedByHash } from '../../engine/flow.js'
import { inboxOffer } from '../../engine/inbox.js'
import {
  instanceOf,
  mayReadStep,
  type ProjectedInstance,
  readInstance,
  readInstanceStep,
} from '../../engine/instances.js'
import { readableLog } from '../../engine/logRead.js'
import { notificationsOf, readableNotification } from '../../engine/notifications.js'
import { eventsOfInstance, type Log } from '../../engine/operation.js'
import { overviewOf } from '../../engine/overview.js'
import { TASK_PREPARED } from '../../engine/prepare.js'
import { readableEvents, readerOfEvents } from '../../engine/readable.js'
import { subjectOf } from '../../engine/request.js'
import { evaluateRules } from '../../engine/rules.js'
import { type StandInRight, withStanding } from '../../engine/standing.js'
import { staysOf } from '../../engine/stays.js'
import { timelineFor } from '../../engine/timeline.js'
import { auditRows } from '../admin.js'
import { grantsFor, standInRights } from '../intents.js'
import { eventsFor } from '../reader.js'
import { addressOf, GROUPS, PEOPLE, type PersonKey } from './people.js'
import { replayHistory } from './replay.js'

// VT-3, VT-4, FM-3, I8, ADR 0021: no way out of a submission says more than its
// read. People of the demo organization read every submission by every way,
// first with their own grants and then with random ones, and the test works out on
// its own, from the events, what each may see.

const users = Object.fromEntries(PEOPLE.map(({ key }) => [key, `u-${key}`])) as Record<
  PersonKey,
  string
>
const { log, instances } = replayHistory({
  users,
  addresses: Object.fromEntries(PEOPLE.map((person) => [person.key, addressOf(person)])) as Record<
    PersonKey,
    string
  >,
  groups: {
    staff: 'g-staff',
    contracts: 'g-contracts',
    positions: 'g-positions',
    conflicts: 'g-conflicts',
  },
  seed: 'test',
  now: Date.UTC(2027, 2, 10, 15, 30),
})

type Case = {
  readonly person: string
  readonly grants: readonly Grant[]
  readonly instance: ProjectedInstance
  readonly definition: FlowDefinition
  /** For whom the person stands in now (AS-8); the instance then holds what they have on it. */
  readonly standing?: readonly StandInRight[]
}

/** The keys of the fields that a person has, from the events alone. */
function expectedFields({ person, grants, instance, definition }: Case): ReadonlySet<string> {
  const whole = grants.some(
    (grant) =>
      grant.scopes.includes('instance.read') &&
      ['*', `flow:${instance.flow}`, 'flow:*'].includes(grant.resource)
  )
  const had = new Set<unknown>(
    instance.assignees.filter((entry) => entry.members.includes(person)).map((entry) => entry.step)
  )
  for (const event of log) {
    if (event.payload.instanceId === instance.instanceId && event.actor === person) {
      if (/^step\.(claimed|completed|decided)/.test(event.type)) had.add(event.payload.step)
    }
  }
  if (person === instance.starter) had.add(definition.steps[0]?.key)
  // A stand-in has the open step of the person who is away, and nothing else of theirs (AS-8).
  if (instance.standing?.some(({ standIn }) => standIn === person)) had.add(instance.currentStep)
  if (instance.submitted === false && person !== instance.starter) return new Set()
  return new Set(
    definition.steps.flatMap((step) => {
      if (!whole && !had.has(step.key)) return []
      const keys = fieldsOf(step).map(({ key }) => key)
      if (whole) return keys
      const { fields } = evaluateRules(step, instance.values ?? {}, person)
      return keys.filter((key) => fields[key]?.visible && !fields[key].skipped)
    })
  )
}

/** Every key under a `values`, a `signatures` or a `covers` anywhere in an answer. */
function keysIn(answer: unknown, found = new Set<string>()): ReadonlySet<string> {
  if (Array.isArray(answer)) for (const entry of answer) keysIn(entry, found)
  else if (typeof answer === 'object' && answer !== null) {
    for (const [name, value] of Object.entries(answer)) {
      if (['values', 'signatures', 'covers'].includes(name) && !Array.isArray(value)) {
        for (const key of Object.keys(value ?? {})) found.add(key)
      }
      keysIn(value, found)
    }
  }
  return found
}

function leaksOf(one: Case, raw = false): readonly string[] {
  const { person, grants, instance, definition } = one
  const context = { flow: instance.flow, definition, log, grants }
  const id = instance.instanceId
  const own = log.filter((event) => event.payload.instanceId === id)
  const view = readInstance(person, instance, context)
  // A step that the submission did not reach may have a rule on an answer that nobody gave.
  const known = (step: FlowStep) => {
    try {
      return evaluateRules(step, instance.values ?? {}, person) !== undefined
    } catch {
      return false
    }
  }
  const forms = definition.steps.map((step) =>
    mayReadStep(person, instance, context, step.key) && known(step)
      ? readInstanceStep(person, instance, context, step.key)
      : undefined
  )
  const reached = new Set(definition.steps.map((step) => step.key))
  // The subject that a form could show at the most: each of its fields in turn.
  const subjects = definition.steps.flatMap(fieldsOf).map(({ key }) =>
    subjectOf(person, {
      instance,
      context: { ...context, definition: { ...definition, title: `{${key}}` } },
      form: 'Form',
      reached,
    })
  )
  // Every notification that the events could give this person, also the ones for others.
  const { standing = [] } = one
  const live = (each: ProjectedInstance) => {
    const form = publishedByHash(log, each.definitionVersion)?.definition
    return form === undefined ? each : withStanding(each, each.flow, form, standing)
  }
  const shown = readerOfEvents(person, log, grants, live)
  const told = own
    .flatMap((event) =>
      notificationsOf(event, { starterOf: () => instance.starter, instanceAt: () => id })
    )
    .flatMap((one) =>
      one.id.endsWith(':starter') || one.to === person
        ? (readableNotification({ ...one, to: person }, shown) ?? [])
        : []
    )
  const events = {
    log: readableLog(log, person, { grants, instanceId: id, standing }),
    timeline: timelineFor(readableEvents(own, person, log, grants, live), {}),
    // The administrator's state and the change feed pass the events by themselves.
    state: readableEvents(own, person, log, grants, live),
  }
  const answers: Record<string, unknown> = {
    read: view,
    forms: forms.map((form) => ({ values: form?.values, signatures: form?.signatures })),
    subjects,
    // A message to this person may repeat a comment to them, so only the event behind it counts.
    notifications: told.map(({ event, comment, id }) => ({
      event,
      ...(id.endsWith(':starter') ? { comment } : {}),
    })),
    csv: { values: exportedValues(person, instance, context, reached) },
    files: {
      values: Object.fromEntries(
        shownFiles(definition, {
          ...exportedValues(person, instance, context, reached),
          ...view?.values,
        })
      ),
    },
    // The inbox and the report over every form say what a request wants and never what it holds.
    inbox:
      view === undefined
        ? undefined
        : inboxOffer(
            person,
            { instance, definition, pending: true },
            { grants, values: instance.values ?? {} }
          ),
    report: view === undefined ? undefined : reportOf(instance, definition, own),
    ...events,
    ...(raw ? { raw: own } : {}),
  }
  const may = expectedFields(one)
  // Who is on a submission is no answer of its form, also where an answer names them (VT-1).
  const on: readonly unknown[] = peopleOn(instance)
  const hidden = Object.entries(instance.values ?? {}).filter(
    ([key, value]) => !may.has(key) && !on.includes(value)
  )
  const open = JSON.stringify(Object.entries(instance.values ?? {}).filter(([key]) => may.has(key)))
  // What people wrote to each other may repeat an answer; whoever reads the words may.
  const notes = [
    ...(view?.notes ?? []).map((note) => note.comment),
    ...(view?.ended?.comment === undefined ? [] : [view.ended.comment]),
    ...visibleComments(person, instance, context).flatMap(({ text, original }) => [
      text,
      original ?? text,
    ]),
  ]
  // What an agent prepared is for its person and for those who have the step (AG-4).
  const prepared = own.filter(
    (event) =>
      event.type === TASK_PREPARED &&
      view !== undefined &&
      (event.actor === person ||
        instance.assignees.some(
          ({ step, members }) => step === event.payload.step && members.includes(person)
        ))
  )
  notes.push(...prepared.map((event) => String(event.payload.comment)))
  const written = own.flatMap(({ payload }) =>
    [payload.comment, payload.text].filter((text) => typeof text === 'string')
  )
  const leaks: string[] = []
  for (const [way, answer] of Object.entries(answers)) {
    if (answer === undefined) continue
    for (const key of keysIn(answer)) if (!may.has(key)) leaks.push(`${way}: the field ${key}`)
    const text = JSON.stringify(answer)
    for (const [key, value] of hidden) {
      const said = JSON.stringify(value)
      if (said.length > 14 && !open.includes(said) && text.includes(said)) {
        leaks.push(`${way}: the text of ${key}`)
      }
    }
    for (const comment of written) {
      if (!notes.includes(comment) && text.includes(JSON.stringify(comment))) {
        leaks.push(`${way}: the comment "${comment}"`)
      }
    }
  }
  return leaks.map((leak) => `${person} ${instance.flow} ${id} ${leak}`)
}

/** The report over every form, from one request that the person reads. */
function reportOf(instance: ProjectedInstance, definition: FlowDefinition, own: Log) {
  const now = own[own.length - 1]?.at ?? 0
  const row = boardRow(instance, { definition, log: own, now })
  return overviewOf([{ row, definition, log: own, stays: staysOf(definition, own) }], {
    from: 0,
    to: now + 1,
  })
}

const cases = instances.map(({ id }) => {
  const instance = instanceOf(log, id)
  const definition = instance && publishedByHash(log, instance.definitionVersion)?.definition
  if (!instance || !definition) throw new Error('the log lost a submission')
  return { instance, definition }
})

const actingOf = (key: PersonKey) => ({
  id: users[key],
  groups: Object.entries(GROUPS)
    .filter(([, group]) => (group.members as readonly PersonKey[]).includes(key))
    .map(([name]) => `g-${name}`),
})

/** Who had anything to do with a submission: they made it, had a step of it or acted on it. */
function peopleOn({ instanceId, starter, assignees }: ProjectedInstance): readonly string[] {
  const actors = eventsOfInstance(log, instanceId).map(({ actor }) => actor)
  const members = assignees.flatMap((assignee) => assignee.members)
  return [...new Set([starter, ...actors, ...members])].filter((id) => id !== undefined)
}

test('VT-4 I8 no way out of a submission holds what its read hides from a person', () => {
  // Every submission is read by somebody who is on it and by one of all.
  const random = numbers(20_261_225)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T
  const acting = new Map(PEOPLE.map(({ key }) => [users[key], actingOf(key)]))
  const grantsBy = new Map([...acting].map(([id, person]) => [id, grantsFor(log, person)]))
  let hidden = 0
  const leaks = cases.flatMap((one) => {
    const on = peopleOn(one.instance).filter((id) => acting.has(id))
    return [...new Set([pick(on), pick([...acting.keys()])])].flatMap((person) => {
      const full = { ...one, person, grants: grantsBy.get(person) ?? [] }
      hidden += Object.keys(one.instance.values ?? {}).length - expectedFields(full).size
      return leaksOf(full)
    })
  })
  expect(leaks).toEqual([])
  expect(hidden, 'the demo hides something').toBeGreaterThan(100)
  // The check sees a leak when there is one: the events as the log holds them.
  const reader = { ...cases[0], person: 'u-nobody', grants: [] } as Case
  expect(leaksOf(reader, true).length).toBeGreaterThan(3)
}, 30_000)

test('#318 AS-8 I8 a stand-in reads what the open step of the person shows, and nothing more', () => {
  const now = log.at(-1)?.at ?? 0
  const away = awayAt(log, now)
  const standing = standInRights(away, (id) => {
    const key = PEOPLE.find((person) => users[person.key] === id)?.key as PersonKey
    return grantsFor(log, actingOf(key))
  })
  let read = 0
  const leaks = away.flatMap(({ standIn }) => {
    const key = PEOPLE.find((person) => users[person.key] === standIn)?.key as PersonKey
    const grants = grantsFor(log, actingOf(key))
    return cases.flatMap(({ instance, definition }) => {
      const theirs = withStanding(instance, instance.flow, definition, standing)
      if (theirs.standing === undefined) return []
      const full = { person: standIn, grants, definition, standing }
      // Without the right they are not on it at all, unless they were before.
      if (readInstance(standIn, instance, { flow: instance.flow, definition, log, grants }))
        return []
      read += 1
      expect(expectedFields({ ...full, instance: theirs }).size).toBeGreaterThan(0)
      return leaksOf({ ...full, instance: theirs })
    })
  })
  expect(leaks).toEqual([])
  expect(read, 'the stand-in of the demo has work').toBeGreaterThan(0)
})

test('VT-4 I8 the same holds for random grants and random assignees', () => {
  const random = numbers(20_261_224)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T
  const scopes = ['instance.read', 'instance.timeline', 'org.grants', 'task.reassign', 'flow.read']
  const leaks: string[] = []
  for (let round = 0; round < 250; round += 1) {
    const { instance, definition } = pick(cases)
    const person = users[pick(PEOPLE).key]
    const grants = Array.from({ length: Math.floor(random() * 4) }, (): Grant => {
      const scope = pick(scopes)
      const step = pick(definition.steps)
      return random() < 0.3
        ? {
            principal: person,
            scopes: [`step.outcome:${pick(step.outcomes ?? ['approve'])}`],
            resource: `flow:${instance.flow}/step:${step.key}`,
          }
        : {
            principal: person,
            scopes: [scope],
            resource: scope === 'org.grants' ? 'org' : pick(['*', `flow:${instance.flow}`]),
          }
    })
    leaks.push(...leaksOf({ person, grants, instance, definition }))
  }
  expect(leaks).toEqual([])
}, 30_000)

test('AC-6 I8 the audit log tells an administrator no comment that they may not read', () => {
  const names = {
    get: () => undefined,
    labelsOf: () => ({}),
    nameOf: () => undefined,
    titleOf: (slug: string) => slug,
  }
  let withheld = 0
  const leaks = PEOPLE.filter((_, index) => index % 6 === 0).flatMap(({ key }) => {
    const person = actingOf(key)
    const org: Grant = { principal: person.id, scopes: ['org.grants'], resource: 'org' }
    const grants = [...grantsFor(log, person), org]
    const reader = { id: person.id, grants, resolve: () => [], standing: [] }
    const shown = eventsFor(reader, log)
    const rows = new Map(
      [...auditRows(log, reader, names, { limit: 0 })].map((row) => [row.seq, row])
    )
    return log.flatMap((event) => {
      const words = event.payload.comment ?? event.payload.text
      const read = shown(event)
      const row = rows.get(event.seq)
      if (typeof words !== 'string') return []
      if (read !== undefined && (read.payload.comment ?? read.payload.text) === words) return []
      withheld += 1
      return row !== undefined && (read === undefined || JSON.stringify(row).includes(words))
        ? [`${key} ${event.seq} ${words}`]
        : []
    })
  })
  expect(leaks).toEqual([])
  expect(withheld, 'the demo withholds something').toBeGreaterThan(10)
}, 30_000)

/** A stream of numbers from a seed, so a failure repeats (I6). */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

test('VT-4 the log is untouched, and a reader of the flow gets it whole but for drafts', () => {
  const before = JSON.stringify(log)
  const grants: readonly Grant[] = [
    { principal: 'u-x', scopes: ['org.grants', 'instance.read'], resource: '*' },
  ]
  const read = readableLog(log as Log, 'u-x', { grants })
  expect(JSON.stringify(log)).toBe(before)
  // A request that went back to its starter is a private draft again (ADR 0014).
  const drafts = new Set(
    cases.flatMap(({ instance }) => (instance.submitted === false ? [instance.instanceId] : []))
  )
  const submits = (events: Log) =>
    events.filter(
      ({ type, payload }) =>
        type === 'instance.submitted@1' && !drafts.has(String(payload.instanceId))
    )
  expect(submits(read)).toEqual(submits(log))
  const typed = read.filter(({ type }) => /^(draft\.edited|instance\.started)/.test(type))
  expect(typed.length).toBeGreaterThan(10)
  expect(typed.every(({ payload }) => payload.values === undefined)).toBe(true)
})
