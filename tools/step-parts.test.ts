import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { claim, STEP_COMPLETED } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { readCases } from '../engine/caseFile.js'
import { runCases } from '../engine/cases.js'
import { compileRules } from '../engine/compile.js'
import { DECIDER_REMOVED, decide, STEP_DECIDED } from '../engine/decide.js'
import { type FlowDefinition, type JsonValue, parse, serialize } from '../engine/definition.js'
import { dryRun } from '../engine/dryrun.js'
import { classifyChange } from '../engine/edit.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf, readInstance, readInstanceStep } from '../engine/instances.js'
import { deprovision } from '../engine/membership.js'
import { notificationsOf } from '../engine/notifications.js'
import type { Event, Operation, OperationDeps } from '../engine/operation.js'
import { outboxOfEvent } from '../engine/outbox.js'
import { partWarnings } from '../engine/parts.js'
import { reassign } from '../engine/reassign.js'
import { remind } from '../engine/remind.js'
import { timerMails, timersOfParts } from '../engine/reminders.js'
import { type TargetResolver, UNROUTABLE_ALERT, UNROUTABLE_QUEUE } from '../engine/routing.js'
import { loadSandbox } from '../engine/sandbox.js'
import { sendBack } from '../engine/sendBack.js'
import { staysOf } from '../engine/stays.js'
import { startInstance, submitInstance } from '../engine/submission.js'
import { timeline } from '../engine/timeline.js'
import { trackerOf } from '../engine/tracker.js'
import { undoAction, undoableAction } from '../engine/undo.js'
import { stepOf } from '../interface/app/builder/edits.js'
import { readModel, writeDefinition } from '../interface/app/builder/model.js'
import { addPart, divideStep, removePart, uniteStep } from '../interface/app/builder/parts.js'
import { defineFlow } from '../sdk/index.js'

// Issue #317, S20, WF-6, ADR 0037: a step whose parts decide side by side.

const repo = join(import.meta.dirname, '..')
const SAM = 'user:sam'
const LEE = 'user:lee'
const ANA = 'user:ana'
const KIM = 'user:kim'
const JO = 'user:jo'
const PRIYA = 'user:priya'
const SLUG = 'purchase'
const ID = 'inst-1'
const OWNER: readonly Grant[] = [
  { principal: PRIYA, scopes: ['task.reassign'], resource: `flow:${SLUG}` },
]
const DECIDER: readonly Grant[] = ['approve', 'reject', 'send_back', 'return'].map((name) => ({
  principal: 'anyone',
  scopes: [`step.outcome:${name}`],
  resource: `flow:${SLUG}/step:review`,
}))
const SMALL = { '<=': [{ var: 'amount' }, 5000] }

/** Legal asks one person, finance two, and IT only when the request says so. */
const PARTS = [
  { key: 'legal', label: 'Legal', targets: [{ team: 'legal' }] },
  {
    key: 'finance',
    targets: [{ team: 'finance' }],
    completion: { count: 2 },
    skipWhen: SMALL,
    fields: ['amount', 'account'],
  },
  { key: 'it', label: 'IT', targets: [{ team: 'it' }], fields: ['title'], deadlineMinutes: 60 },
]

function flowOf(extra: Record<string, unknown> = {}, parts: unknown = PARTS): FlowDefinition {
  const fields = [
    { key: 'title', control: 'text' },
    { key: 'amount', control: 'number' },
    { key: 'account', control: 'text' },
  ]
  return parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields,
          editable: ['title', 'amount', 'account'],
        },
        {
          key: 'review',
          label: 'Reviews',
          fields,
          outcomes: ['approve', 'reject', 'send_back'],
          reminderMinutes: 30,
          deadlineMinutes: 90,
          parts,
          ...extra,
        },
        { key: 'order', targets: [{ user: PRIYA }], outcomes: ['file'] },
      ],
    })
  )
}

const TEAMS: Readonly<Record<string, readonly string[]>> = {
  legal: [LEE, ANA],
  finance: [ANA, KIM, JO],
  it: [JO],
}

/** One run of a flow on a log, so that every check reads the state back from the events (I4). */
class Run {
  state: State = emptyState
  private n = 0
  readonly definition: FlowDefinition
  teams: Record<string, readonly string[]>

  constructor(
    definition = flowOf(),
    teams: Record<string, readonly string[]> = TEAMS,
    amount: JsonValue = 9000
  ) {
    this.definition = definition
    this.teams = teams
    const pushed = push(createFlow(SLUG), definition, this.deps(), PRIYA)
    const released = publish(pushed.flow, this.deps(), PRIYA)
    this.add(pushed.operation)
    this.add(released.operation)
    const started = startInstance(
      { slug: SLUG, versions: released.flow.versions },
      ID,
      { title: 'A telescope', amount, account: '4711' },
      SAM,
      this.deps(),
      this.resolve
    )
    this.add(started.operation)
    this.submit()
  }

  resolve: TargetResolver = (target) => {
    if ('team' in target) return this.teams[target.team] ?? []
    if ('user' in target) return [target.user]
    return 'starter' in target ? [SAM] : []
  }

  deps(): OperationDeps {
    this.n += 1
    const n = this.n
    return { clock: () => n * 1000, ids: () => `op-${n}` }
  }

  add(operation: Operation | undefined): Event {
    if (operation === undefined) throw new Error('the engine refused')
    this.state = apply(operation, this.state)
    return this.state.log[this.state.log.length - 1]
  }

  submit(values: Record<string, JsonValue> = {}): Event {
    const at = this.instance.version ?? 0
    const result = submitInstance(this.instance, SAM, values, at, this.context, this.deps())
    if (!result.accepted) throw new Error(result.reason)
    return this.both(result)
  }

  /** Record a result. The write and the fold of its event agree (I4). */
  both(result: { readonly operation?: Operation; readonly instance: unknown }): Event {
    const event = this.add(result.operation)
    expect(instanceOf(this.state.log, ID)).toMatchObject(
      JSON.parse(JSON.stringify(result.instance))
    )
    return event
  }

  get instance() {
    const instance = instanceOf(this.state.log, ID)
    if (instance === undefined) throw new Error('no instance')
    return instance
  }

  get step() {
    return trackerOf(this.instance, this.definition, this.state.log)[1]
  }

  /** Where each part stands, by key. */
  get parts() {
    return Object.fromEntries((this.step.parts ?? []).map((part) => [part.key, part.state]))
  }

  get context() {
    const { definition, resolve } = this
    return { flow: SLUG, definition, grants: DECIDER, resolve, owner: PRIYA }
  }

  try(actor: string, part?: string, outcome = 'approve', comment?: string) {
    const version = this.instance.version ?? 0
    const { instance, context } = this
    const deps = this.deps()
    const result = decide(instance, actor, outcome, comment, version, context, deps, part)
    if (result.operation === undefined) return { reason: result.reason }
    return { event: this.both(result), reason: undefined }
  }

  undo(actor: string, seq: number) {
    const context = {
      flow: SLUG,
      definition: this.definition,
      log: this.state.log,
      grants: [],
      now: 100_000,
      undoPeriod: 3_600_000,
    }
    const { instance } = this
    const why = 'changed my mind'
    const result = undoAction(
      instance,
      actor,
      seq,
      why,
      instance.version ?? 0,
      context,
      this.deps()
    )
    if (result.operation !== undefined) this.add(result.operation)
    return result
  }

  view(actor: string) {
    const context = {
      flow: SLUG,
      definition: this.definition,
      log: this.state.log,
      grants: DECIDER,
    }
    return readInstance(actor, this.instance, context, this.resolve)
  }

  count(type: string): number {
    return this.state.log.filter((event) => event.type === type).length
  }
}

const schemaOf = (path: string) =>
  new Ajv2020({ logger: false }).compile(JSON.parse(readFileSync(join(repo, path), 'utf8')))

/** A step that asks two people, each for a part of their own. */
const TWO_PARTS = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: [], editable: [] },
    {
      key: 'review',
      outcomes: ['approve', 'send_back'],
      parts: [
        { key: 'advisor', targets: [{ user: 'user:lee' }] },
        { key: 'registrar', targets: [{ team: 'registrar' }] },
      ],
    },
  ],
}

test('#317 WF-6 a step has parts, and each part names its own people', () => {
  const definition = parse(JSON.stringify(TWO_PARTS))
  expect(JSON.parse(serialize(definition)).steps[1].parts).toHaveLength(2)
})

test('#317 DF-1 the schema of a form accepts a step with parts', () => {
  const schema = JSON.parse(readFileSync(join(repo, 'schemas/flow/v2.json'), 'utf8'))
  const ajv = new Ajv2020({ strict: false, allErrors: true })
  expect(ajv.validate(schema, TWO_PARTS), ajv.errorsText()).toBe(true)
})

test('#317 the reader takes parts and writes them back byte for byte (WF-6, I9)', () => {
  const definition = flowOf()
  const [, review] = definition.steps
  expect(review.parts?.map(({ key }) => key)).toEqual(['legal', 'finance', 'it'])
  const file = serialize(definition)
  expect(serialize(parse(file))).toBe(file)
  // The file does not say that the step has no targets; the reader takes an empty list too.
  expect(JSON.parse(file).steps[1]).not.toHaveProperty('targets')
  expect(serialize(flowOf({ targets: [] }))).toBe(file)
  expect(schemaOf('schemas/flow/v2.json')(JSON.parse(file))).toBe(true)
})

test('#317 the reader and the schema refuse parts that cannot work (WF-6)', () => {
  const valid = schemaOf('schemas/flow/v2.json')
  const [legal, finance] = PARTS
  const wrong: readonly [string, Record<string, unknown>, unknown?, string?][] = [
    ['two or more', {}, [legal]],
    ['two parts with the key legal', {}, [legal, legal], 'the schema cannot say it'],
    ['cannot have targets of its own', { targets: [{ user: LEE }] }],
    ['cannot set completion', { completion: 'all' }],
    ['cannot set takeover', { takeover: 'always' }],
    ['cannot have editable fields', { editable: ['title'] }],
    ['goes to nobody', {}, [legal, { ...finance, targets: [] }]],
    ['cannot set takeover', {}, [legal, { ...finance, takeover: 'always' }]],
    ['does not show: price', {}, [legal, { ...finance, fields: ['price'] }], 'nor this'],
    ['does not show: account', { visible: ['title', 'amount'] }, PARTS, 'nor this'],
    ['has no key', {}, [legal, { targets: [{ user: LEE }] }]],
    ['positive integer', {}, [legal, { ...finance, completion: { count: 0 } }]],
    ['positive integer', {}, [legal, { ...finance, deadlineMinutes: 0 }]],
  ]
  for (const [reason, extra, parts, onlyReader] of wrong) {
    expect(() => flowOf(extra, parts ?? PARTS), reason).toThrow(reason)
    const document = JSON.parse(serialize(flowOf()))
    Object.assign(document.steps[1], extra, { parts: parts ?? PARTS })
    expect(valid(document), reason).toBe(onlyReader !== undefined)
  }
  const first = JSON.parse(serialize(flowOf()))
  first.steps.shift()
  expect(() => parse(JSON.stringify(first))).toThrow('request form')
  expect(() => flowOf({ parts: undefined })).toThrow('targets must be an array')
})

test('#317 a change of a part names the part, and only its words are an edit (DF-5, DF-6)', () => {
  const [legal, finance, it] = PARTS
  const paths = (parts: unknown) =>
    classifyChange(flowOf(), flowOf({}, parts)).map((change) => [change.class, change.path])
  expect(paths([{ ...legal, label: 'Counsel' }, finance, it])).toEqual([
    ['edit', '/steps/review/parts/legal/label'],
  ])
  expect(paths([legal, { ...finance, completion: 'all' }])).toEqual([
    ['structural', '/steps/review/parts/it'],
    ['structural', '/steps/review/parts/finance/completion'],
  ])
  expect(paths([finance, legal, it])).toEqual([['structural', '/steps/review/parts']])
  const plain = flowOf({ parts: undefined, targets: [{ user: LEE }] })
  expect(classifyChange(plain, flowOf()).map(({ path }) => path)).toEqual([
    '/steps/review/targets',
    '/steps/review/parts',
  ])
})

test('#317 a flow whose parts can all be left out gets a warning (WF-6)', () => {
  expect(partWarnings(flowOf().steps)).toEqual([])
  const all = PARTS.map((part) => ({ ...part, skipWhen: SMALL }))
  expect(partWarnings(flowOf({}, all).steps)[0]).toContain('step review: every part')
})

test('#317 S20 the step is one, and it closes one time, when each part has approved (WF-6, WF-1)', () => {
  const run = new Run()
  expect(run.step).toMatchObject({ state: 'unopened', completion: 'all', required: 3 })
  expect(run.parts).toEqual({ legal: 'waiting', finance: 'waiting', it: 'waiting' })
  const submitted = run.state.log[run.state.log.length - 1]
  // One email for each person, with every part that they decide for.
  expect(outboxOfEvent(submitted).map(({ payload }) => [payload.to, payload.parts])).toEqual([
    [LEE, ['legal']],
    [ANA, ['legal', 'finance']],
    [KIM, ['finance']],
    [JO, ['finance', 'it']],
  ])

  // One person of legal is enough, with no claim first.
  expect(claim(run.instance, LEE, run.instance.version ?? 0, run.deps()).reason).toContain(
    'nothing to claim'
  )
  expect(run.try(LEE).event).toMatchObject({
    type: STEP_DECIDED,
    payload: { part: 'legal', approvedParts: ['legal'] },
  })
  expect(run.try(KIM).event?.payload).not.toHaveProperty('approvedParts')
  expect(run.parts).toEqual({ legal: 'approved', finance: 'waiting', it: 'waiting' })
  // Ana has nothing to do for legal any more, and still counts for finance.
  expect(run.step.parts?.map(({ pending }) => pending)).toEqual([[], [ANA, JO], [JO]])
  expect(run.try(JO, 'finance').event?.payload.approvedParts).toEqual(['finance'])
  expect(run.step).toMatchObject({ required: 3, pending: [JO] })
  expect(run.instance.currentStep).toBe('review')

  expect(run.try(JO, 'it').event).toMatchObject({
    type: STEP_COMPLETED,
    payload: { step: 'review', part: 'it', decision: true, currentStep: 'order' },
  })
  expect(run.instance.currentStep).toBe('order')
  expect(run.count(STEP_COMPLETED)).toBe(1)
  expect(run.parts).toEqual({ legal: 'approved', finance: 'approved', it: 'approved' })
  expect(timeline(run.state.log).flatMap(({ part }) => part ?? [])).toEqual([
    'legal',
    'finance',
    'finance',
    'it',
  ])
  for (const name of ['step.decided@1', 'step.completed@1', 'instance.submitted@1']) {
    const valid = schemaOf(`schemas/events/${name}.json`)
    for (const { type, payload } of run.state.log) {
      if (type === name) expect(valid(payload), JSON.stringify(valid.errors)).toBe(true)
    }
  }
})

test('#317 S20 a person in two parts has a decision in each, and names the part (WF-6)', () => {
  const run = new Run()
  expect(run.try(ANA).reason).toContain('decides for legal and finance; name the part')
  expect(run.try(ANA, 'it').reason).toContain('not an assignee of the part it')
  expect(run.try(ANA, 'tax').reason).toContain('has no part tax; it has legal, finance, it')
  expect(run.try('user:mo').reason).toContain('not an assignee')
  expect(run.try(ANA, 'legal').event).toBeDefined()
  // A request that is sent twice does not decide for the other part.
  expect(run.try(ANA).reason).toContain('name the part')
  expect(run.try(ANA, 'legal').reason).toContain('already decided')
  expect(run.try(LEE).reason).toContain('legal has approved')
  expect(run.try(ANA, 'finance').event).toBeDefined()
  expect(run.step.decisions?.map(({ actor, part }) => [actor, part])).toEqual([
    [ANA, 'legal'],
    [ANA, 'finance'],
  ])
})

test('#317 S20 a part that does not apply is left out, with its reason (WF-6, I13)', () => {
  const run = new Run(flowOf(), TEAMS, 400)
  expect(run.state.log.at(-1)?.payload.skippedParts).toEqual([
    { part: 'finance', condition: SMALL },
  ])
  expect(run.step).toMatchObject({ required: 2, pending: [LEE, ANA, JO] })
  expect(run.step.parts?.[1]).toEqual({ key: 'finance', state: 'skipped', condition: SMALL })
  // Ana is in one part now, and nobody can decide for the one that is out.
  expect(run.try(ANA).event?.payload.part).toBe('legal')
  expect(run.try(KIM, 'finance').reason).toContain('does not apply')
  expect(run.try(JO).event?.type).toBe(STEP_COMPLETED)
})

test('#317 S20 a step is skipped when no part applies (WF-1)', () => {
  const all = PARTS.map((part) => ({ ...part, skipWhen: SMALL }))
  const run = new Run(flowOf({}, all), TEAMS, 400)
  expect(run.instance.currentStep).toBe('order')
  expect(run.state.log.at(-1)?.payload.skipped).toEqual([
    { step: 'review', condition: { and: [SMALL, SMALL, SMALL] } },
  ])
  // A condition with no answer refuses the submit and names the part.
  const broken = [PARTS[0], { ...PARTS[1], skipWhen: { '<': [{ var: 'none' }, 1] } }]
  expect(() => new Run(flowOf({}, broken))).toThrow('skip condition of part finance of step review')
})

test('#317 S20 another outcome in one part moves the request at once (WF-2, WF-3)', () => {
  const run = new Run()
  run.try(LEE)
  const version = run.instance.version ?? 0
  const back = (actor: string, part?: string) => {
    const words = 'add a quote'
    const { instance, context } = run
    return sendBack(instance, actor, 'request', words, version, context, run.deps(), part)
  }
  expect(back(ANA)).toMatchObject({ accepted: false, refusal: 'holder' })
  const event = run.both(back(KIM))
  expect(event.payload).toMatchObject({ from: 'review', part: 'finance', to: 'request' })
  expect(run.instance).toMatchObject({ currentStep: 'request', submitted: false })
  // What each part had stays on the record.
  expect(run.parts).toEqual({ legal: 'approved', finance: 'decided', it: 'closed' })
  expect(run.step.pending).toEqual([])

  run.submit()
  expect(run.parts).toEqual({ legal: 'waiting', finance: 'waiting', it: 'waiting' })
  expect(run.try(JO, 'it', 'reject', 'no').event).toMatchObject({
    type: STEP_COMPLETED,
    payload: { part: 'it', outcome: 'reject' },
  })
  expect(run.parts).toEqual({ legal: 'closed', finance: 'closed', it: 'decided' })
})

test('#317 S20 two parts that decide on one view both land, and one closes the step (I5)', () => {
  const run = new Run(flowOf({}, [PARTS[0], PARTS[2]]))
  const { instance, context } = run
  const version = instance.version ?? 0
  const [first, second] = [LEE, JO].map((actor) =>
    decide(instance, actor, 'approve', undefined, version, context, run.deps())
  )
  expect([first.operation?.type, second.operation?.type]).toEqual([STEP_DECIDED, STEP_DECIDED])
  run.add(first.operation)
  // The server decides again on the log that has the first one, from the same view.
  const again = decide(run.instance, JO, 'approve', undefined, version, context, run.deps())
  run.add(again.operation)
  expect([run.count(STEP_DECIDED), run.count(STEP_COMPLETED)]).toEqual([1, 1])
})

test('#317 S20 nobody for one part is unroutable, and the others go on (I10)', () => {
  const run = new Run(flowOf(), { ...TEAMS, it: [] })
  const submitted = run.state.log[run.state.log.length - 1]
  expect(submitted.payload.queue).toBe(UNROUTABLE_QUEUE)
  const alert = outboxOfEvent(submitted).find((entry) => entry.operation === UNROUTABLE_ALERT)
  expect(alert?.payload).toEqual({ to: PRIYA, step: 'review', parts: ['it'] })
  expect(run.step.parts?.map(({ unroutable }) => unroutable === true)).toEqual([false, false, true])
  expect(run.try(LEE).event?.type).toBe(STEP_DECIDED)
  expect(run.instance.queue).toBe(UNROUTABLE_QUEUE)

  // The owner gives the part to somebody, and names it because two parts wait.
  const give = (part?: string, to = KIM) => {
    const { instance } = run
    const version = instance.version ?? 0
    const context = { flow: SLUG, grants: OWNER }
    const why = 'nobody is there'
    return reassign(instance, PRIYA, to, why, version, context, run.deps(), undefined, part)
  }
  expect(give().reason).toContain('name the part: finance, it')
  expect(give('legal').reason).toContain('legal has approved')
  const event = run.both(give('it'))
  expect(schemaOf('schemas/events/task.reassigned@1.json')(event.payload)).toBe(true)
  expect(run.instance.queue).toBeUndefined()
  expect(run.step.parts?.[2]).toMatchObject({ state: 'waiting', pending: [KIM] })
  expect(give('it').reason).toContain('already decides')
})

test('#317 S20 an undo opens the part of the person again and no other (WF-5)', () => {
  const run = new Run()
  const legal = run.try(LEE).event as Event
  run.try(KIM)
  run.try(JO, 'finance')
  expect(run.parts).toMatchObject({ legal: 'approved', finance: 'approved' })
  const context = { flow: SLUG, definition: run.definition, log: run.state.log, grants: [] }
  expect(undoableAction(run.instance, LEE, context)?.seq).toBe(legal.seq)
  expect(run.undo(LEE, legal.seq).accepted).toBe(true)
  expect(run.parts).toEqual({ legal: 'waiting', finance: 'approved', it: 'waiting' })

  // The decision that closed the step is undone as a completion is.
  run.try(LEE)
  const last = run.try(JO, 'it').event as Event
  expect(run.instance.currentStep).toBe('order')
  expect(run.undo(JO, last.seq).accepted).toBe(true)
  expect(run.parts).toEqual({ legal: 'approved', finance: 'approved', it: 'waiting' })
})

test('#317 S20 a person who is gone leaves each of their parts (ID-5)', () => {
  const all = [PARTS[0], { ...PARTS[1], completion: 'all' }]
  const run = new Run(flowOf({}, all), { legal: [LEE, JO], finance: [KIM, JO] })
  run.try(LEE)
  run.try(KIM)
  const gone = deprovision(
    JO,
    (person) => (person === JO ? [] : [person]),
    [run.instance],
    {
      clock: () => 90_000,
      ids: () => run.deps().ids(),
    },
    { contextOf: () => run.context }
  )
  const removed = gone.removals ?? []
  expect(removed.map(({ type }) => type)).toEqual([DECIDER_REMOVED, STEP_COMPLETED])
  expect(removed[0].payload).toMatchObject({ decider: JO, approvedParts: ['finance'] })
  expect(schemaOf('schemas/events/step.decider-removed@1.json')(removed[0].payload)).toBe(true)
  for (const operation of removed) run.add(operation)
  expect(run.instance.currentStep).toBe('order')
  expect(run.parts).toEqual({ legal: 'approved', finance: 'approved' })
})

test('#317 S20 each part has its own reminders and its own deadline (SE-3, SE-4, I3)', () => {
  const run = new Run()
  const [, review] = run.definition.steps
  const timers = timersOfParts(review, { instance: ID, since: 0 }, ['legal', 'it'])
  const minutes = timers.map(({ kind, fireAt, entry }) => [
    entry.payload.part,
    kind,
    fireAt / 60_000,
  ])
  // IT sets its own deadline and takes the reminders from the step.
  expect(minutes).toEqual([
    ['legal', 'reminder', 30],
    ['legal', 'reminder', 60],
    ['legal', 'reminder', 90],
    ['legal', 'escalation', 90],
    ['it', 'reminder', 30],
    ['it', 'reminder', 60],
    ['it', 'escalation', 60],
  ])
  run.try(LEE)
  const round = run.instance.rounds?.review
  const people = timers.map(({ entry }) =>
    timerMails(entry, round).map(({ payload }) => payload.to)
  )
  // Legal has approved, so nobody hears of its deadline.
  expect(people).toEqual([[], [], [], [], [JO], [JO], [JO]])
  // The step is due when the first part that still waits is.
  const due = run.step.parts?.map(({ dueAt }) => ((dueAt ?? 0) - (run.step.startAt ?? 0)) / 60_000)
  expect(due).toEqual([90, 90, 60])
  expect(run.step.dueAt).toBe(run.step.parts?.[2].dueAt)
})

test('#317 S20 a person of a part sees the fields of the part (FM-3, I8, ADR 0021)', () => {
  const run = new Run()
  const shown = (actor: string) => run.view(actor)?.fields.map(({ key }) => key)
  expect(shown(LEE)).toEqual(['title', 'amount', 'account'])
  expect(shown(KIM)).toEqual(['amount', 'account'])
  expect(run.view(KIM)?.values).toEqual({ amount: 9000, account: '4711' })
  // Jo is in finance and in IT.
  expect(shown(JO)).toEqual(['title', 'amount', 'account'])
  const other = new Run(flowOf(), { ...TEAMS, finance: [ANA, KIM] })
  expect(other.view(JO)?.values).toEqual({ title: 'A telescope' })
  const context = { flow: SLUG, definition: other.definition, log: other.state.log, grants: [] }
  const step = readInstanceStep(JO, other.instance, context, 'review', other.resolve)
  expect(step?.values).toEqual({ title: 'A telescope' })
})

test('#317 a rule may read a field that the part does not show (FM-2, FM-3)', () => {
  const rules = [{ when: { '>': [{ var: 'amount' }, 100] }, effect: 'hide', targets: ['title'] }]
  const run = new Run(flowOf({ rules }), { ...TEAMS, finance: [ANA, KIM] })
  expect(run.view(JO)?.fields).toEqual([])
})

test('#317 the time of each part is counted from the entry of the step (VT-9)', () => {
  const run = new Run(flowOf(), TEAMS, 400)
  const entered = run.state.log.at(-1)?.at ?? 0
  const legal = run.try(LEE).event as Event
  // The board reads the events without the assignees (VT-7).
  const bare = () =>
    run.state.log.map((event) => {
      const { assignees: _assignees, outbox: _outbox, ...payload } = event.payload
      return { ...event, payload }
    })
  expect(staysOf(run.definition, bare()).at(-1)).toMatchObject({
    from: entered,
    parts: [{ part: 'legal', to: legal.at }, { part: 'it' }],
  })
  const it = run.try(JO).event as Event
  expect(staysOf(run.definition, bare())[0].parts?.[1]).toEqual({ part: 'it', to: it.at })
})

test('#317 the starter hears which part approved (VT-11)', () => {
  const run = new Run()
  const told = (event: Event | undefined) =>
    notificationsOf(event as Event, { starterOf: () => SAM, instanceAt: () => ID })
  const one = told(run.try(KIM).event)
  expect(one).toMatchObject([{ to: SAM, kind: 'decided', step: 'review', parts: ['finance'] }])
  expect(one[0]).not.toHaveProperty('approved')
  expect(told(run.try(ANA, 'finance').event)).toMatchObject([
    { parts: ['finance'], approved: true },
  ])
})

test('#317 S20 a dry run shows each part, who decides and which ones do not apply (DR-1, I7)', () => {
  const run = new Run()
  const base = { definition: run.definition, actor: SAM, resolve: run.resolve, now: 0 }
  const small = dryRun({
    ...base,
    data: { title: 'x', amount: 1, account: 'a' },
    advanceMs: 3_600_000,
  })
  expect(small.completions?.[0]).toMatchObject({
    step: 'review',
    required: 2,
    parts: [
      { key: 'legal', required: 1, deciders: [LEE, ANA] },
      { key: 'finance', required: 0, deciders: [], condition: SMALL },
      { key: 'it', required: 1, deciders: [JO] },
    ],
  })
  expect(small.assignees.filter(({ step }) => step === 'review').map(({ part }) => part)).toEqual([
    'legal',
    'it',
  ])
  expect(small.timers.filter(({ fired }) => fired).map(({ part, kind }) => [part, kind])).toEqual([
    ['legal', 'reminder'],
    ['legal', 'reminder'],
    ['it', 'reminder'],
    ['it', 'reminder'],
    ['it', 'escalation'],
  ])
})

test('#317 a test case names a part (DX-6)', () => {
  const file = readCases({
    teams: { legal: ['lee', 'ana'], finance: ['ana', 'kim'], it: ['jo'] },
    starter: 'sam',
    people: { [PRIYA]: {} },
    data: { title: 'x', amount: 9000, account: 'a' },
    cases: [
      {
        name: 'finance is left out of a small purchase',
        data: { amount: 10 },
        expect: {
          parts: { review: ['legal', 'it'] },
          who: { review: ['lee', 'ana', 'jo'], 'review/legal': ['lee', 'ana'] },
        },
      },
      {
        name: 'the step waits for the last part',
        actions: [
          { by: 'ana', part: 'legal', outcome: 'approve' },
          { by: 'jo', outcome: 'approve' },
        ],
        expect: { at: 'review', waits: ['finance'] },
      },
      {
        name: 'a person in two parts names one',
        actions: [{ by: 'ana', outcome: 'approve' }],
        expect: { refused: 'name the part' },
      },
      { name: 'wrong', data: { amount: 10 }, expect: { parts: { review: ['finance'] } } },
    ],
  })
  expect(schemaOf('schemas/cases/v1.json')(file)).toBe(true)
  const results = runCases(flowOf(), file)
  expect(results.slice(0, 3).map(({ mismatches }) => mismatches)).toEqual([[], [], []])
  expect(results[3].mismatches[0].why).toContain(
    'review/finance does not apply when amount <= 5000; amount is 10'
  )
})

test('#317 parts in TypeScript, with a rule that runs in the sandbox (DX-5, FM-5)', async () => {
  await loadSandbox()
  const flow = defineFlow({
    fields: { amount: { control: 'number', required: true }, title: { control: 'text' } },
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields: ['amount', 'title'] },
      {
        key: 'review',
        fields: ['amount', 'title'],
        outcomes: ['approve'],
        parts: [
          { key: 'legal', targets: [{ team: 'legal' }] },
          { key: 'finance', targets: [{ team: 'finance' }], skipWhen: (data) => data.amount < 5 },
          // @ts-expect-error a part shows a field that the flow has
          { key: 'it', targets: [{ team: 'it' }], fields: ['price'] },
        ],
      },
    ],
  })
  const [, review] = flow.steps
  const definition = compileRules({
    ...flow,
    steps: [flow.steps[0], { ...review, parts: review.parts?.slice(0, 2) }],
  })
  const read = parse(serialize(definition))
  const base = { definition: read, actor: SAM, resolve: () => [LEE], now: 0 }
  const required = (amount: number) =>
    dryRun({ ...base, data: { amount, title: '' } }).completions?.[0].required
  expect([required(1), required(9)]).toEqual([1, 2])
})

test('#317 VT-13 a reminder that a person sends names the parts that wait for the reader', () => {
  const run = new Run()
  run.try(ANA, 'legal')
  const asked = remind(
    run.instance,
    SAM,
    undefined,
    { grants: [], log: run.state.log, now: 1 },
    run.deps()
  )
  if (!asked.accepted) throw new Error(asked.reason)
  const outbox = asked.operation.payload.outbox as readonly { payload: Record<string, unknown> }[]
  expect(outbox.map(({ payload }) => [payload.to, payload.parts])).toEqual([
    [ANA, ['finance']],
    [KIM, ['finance']],
    [JO, ['finance', 'it']],
  ])
})

test('#317 DF-4 the engine reads what the builder writes for a step with parts', () => {
  const written = JSON.parse(serialize(flowOf()))
  const change = (edit: (step: NonNullable<ReturnType<typeof stepOf>>) => void, key = 'review') => {
    const model = readModel(structuredClone(written))
    const step = stepOf(model, key)
    if (step === undefined) throw new Error('no step')
    edit(step)
    return parse(JSON.stringify(writeDefinition(model))).steps.find((one) => one.key === key)
  }
  expect(change(() => undefined)?.parts).toHaveLength(3)
  expect(change(uniteStep)).toMatchObject({ completion: { count: 4 } })
  expect(change((step) => void removePart(step, 'it'))?.parts).toHaveLength(2)
  const nobody = (step: NonNullable<ReturnType<typeof stepOf>>): void => {
    addPart(step, 'Safety')
  }
  expect(() => change(nobody), 'a part needs people').toThrow('goes to nobody; name a target')
  const divided = change((step) => {
    divideStep(step)
    step.parts[1]?.targets.push('team:legal')
  }, 'order')
  expect(divided?.parts?.map(({ key }) => key)).toEqual(['part_1', 'part_2'])
})
