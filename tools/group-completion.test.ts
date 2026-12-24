import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { claim, complete, STEP_COMPLETED } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { DECIDER_REMOVED, decide, STEP_DECIDED } from '../engine/decide.js'
import { type FlowDefinition, parse, type StepCompletion, serialize } from '../engine/definition.js'
import { dryRun } from '../engine/dryrun.js'
import { classifyChange } from '../engine/edit.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { currentRound } from '../engine/group.js'
import { instanceOf, readInstance } from '../engine/instances.js'
import { deprovision } from '../engine/membership.js'
import type { Event, Operation, OperationDeps } from '../engine/operation.js'
import { outboxOfEvent } from '../engine/outbox.js'
import { reassign } from '../engine/reassign.js'
import { dueEscalation, dueReminders, TIMER_FIRED } from '../engine/reminders.js'
import { type TargetResolver, UNROUTABLE_ALERT, UNROUTABLE_QUEUE } from '../engine/routing.js'
import { sendBack } from '../engine/sendBack.js'
import { ASSIGNMENT_EMAIL, startInstance, submitInstance } from '../engine/submission.js'
import { timeline } from '../engine/timeline.js'
import { trackerOf } from '../engine/tracker.js'
import { undoAction, undoableAction } from '../engine/undo.js'
import { withdraw } from '../engine/withdraw.js'

// Issue #293, S17, AS-7, ADR 0017: a step that needs several decisions.

const repo = join(import.meta.dirname, '..')
const SAM = 'user:sam'
const LEE = 'user:lee'
const ANA = 'user:ana'
const JORDAN = 'user:jordan'
const PRIYA = 'user:priya'
const KIM = 'user:kim'
const SLUG = 'grant-request'
const ID = 'inst-1'
const OWNER: readonly Grant[] = [
  { principal: PRIYA, scopes: ['task.reassign'], resource: `flow:${SLUG}` },
]
const DECIDER: readonly Grant[] = ['approve', 'reject', 'send_back'].map((name) => ({
  principal: 'anyone',
  scopes: [`step.outcome:${name}`],
  resource: `flow:${SLUG}`,
}))

function flowOf(completion: StepCompletion, extra: Record<string, unknown> = {}): FlowDefinition {
  return parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'title', control: 'text' }],
          editable: ['title'],
        },
        {
          key: 'committee',
          targets: [{ team: 'committee' }],
          outcomes: ['approve', 'reject', 'send_back'],
          completion,
          ...extra,
        },
        { key: 'record', targets: [{ user: PRIYA }], outcomes: ['file'] },
      ],
    })
  )
}

function resolverOf(members: readonly string[]): TargetResolver {
  return (target) => {
    if ('team' in target) return members
    if ('user' in target) return [target.user]
    return 'starter' in target ? [SAM] : []
  }
}

/** One run of a flow on a log, so that every check reads the state back from the events (I4). */
class Run {
  state: State = emptyState
  private n = 0
  readonly definition: FlowDefinition
  resolve: TargetResolver

  constructor(definition: FlowDefinition, members: readonly string[] = [LEE, ANA, JORDAN]) {
    this.definition = definition
    this.resolve = resolverOf(members)
    const pushed = push(createFlow(SLUG), definition, this.deps(), PRIYA)
    const released = publish(pushed.flow, this.deps(), PRIYA)
    this.add(pushed.operation)
    this.add(released.operation)
    const started = startInstance(
      { slug: SLUG, versions: released.flow.versions },
      ID,
      { title: 'A telescope' },
      SAM,
      this.deps(),
      this.resolve
    )
    this.add(started.operation)
    this.submit()
  }

  deps(): OperationDeps {
    this.n += 1
    const n = this.n
    return { clock: () => n * 1000, ids: () => `op-${n}` }
  }

  /** Sources for a change that records several operations. */
  many(): OperationDeps {
    return { clock: () => 90_000, ids: () => this.deps().ids() }
  }

  add(operation: Operation | undefined): Event {
    if (operation === undefined) throw new Error('the engine refused')
    this.state = apply(operation, this.state)
    return this.state.log[this.state.log.length - 1]
  }

  submit(): void {
    const at = this.instance.version ?? 0
    const context = { flow: SLUG, definition: this.definition, resolve: this.resolve, owner: PRIYA }
    this.add(submitInstance(this.instance, SAM, {}, at, context, this.deps()).operation)
  }

  get instance() {
    const instance = instanceOf(this.state.log, ID)
    if (instance === undefined) throw new Error('no instance')
    return instance
  }

  get step() {
    return trackerOf(this.instance, this.definition, this.state.log)[1]
  }

  try(actor: string, outcome = 'approve', comment?: string, version = this.instance.version ?? 0) {
    const result = decide(
      this.instance,
      actor,
      outcome,
      comment,
      version,
      this.context,
      this.deps()
    )
    if (result.operation !== undefined) {
      // The write and the fold of its event agree (I4).
      const event = this.add(result.operation)
      expect(instanceOf(this.state.log, ID)).toMatchObject(
        JSON.parse(JSON.stringify(result.instance))
      )
      return { event, reason: undefined }
    }
    return { event: undefined, reason: result.reason }
  }

  get context() {
    return {
      flow: SLUG,
      definition: this.definition,
      grants: DECIDER,
      resolve: this.resolve,
      owner: PRIYA,
    }
  }

  undo(actor: string, seq: number, grants: readonly Grant[] = []) {
    const result = undoAction(
      this.instance,
      actor,
      seq,
      'changed my mind',
      this.instance.version ?? 0,
      {
        flow: SLUG,
        definition: this.definition,
        log: this.state.log,
        grants,
        now: 100_000,
        undoPeriod: 3_600_000,
      },
      this.deps()
    )
    if (result.operation !== undefined) this.add(result.operation)
    return result
  }

  count(type: string): number {
    return this.state.log.filter((event) => event.type === type).length
  }
}

test('#293 the reader takes a completion policy and writes it back byte for byte (AS-7, I9)', () => {
  for (const completion of ['first', 'all', { count: 2 }] as const) {
    const definition = flowOf(completion)
    expect(definition.steps[1]?.completion).toEqual(completion)
    expect(serialize(parse(serialize(definition)))).toBe(serialize(definition))
  }
  const schema = JSON.parse(readFileSync(join(repo, 'schemas/flow/v2.json'), 'utf8'))
  const valid = new Ajv2020({ logger: false }).compile(schema)
  expect(valid(JSON.parse(serialize(flowOf({ count: 2 }))))).toBe(true)
  for (const wrong of ['most', { count: 0 }, { count: 1.5 }, { count: 2, of: 3 }, 2, null]) {
    expect(() => flowOf(wrong as StepCompletion)).toThrow('AS-7')
    const document = JSON.parse(serialize(flowOf('all')))
    document.steps[1].completion = wrong
    expect(valid(document)).toBe(false)
  }
})

test('#293 a step that takes several decisions has no editable fields and is not the request form (AS-7)', () => {
  const fields = { fields: [{ key: 'note', control: 'text' }] }
  expect(() => flowOf('all', { ...fields, editable: ['note'] })).toThrow('editable')
  expect(flowOf('first', { ...fields, editable: ['note'] }).steps[1]?.editable).toEqual(['note'])
  expect(flowOf('all', { ...fields, editable: [] }).steps[1]?.completion).toBe('all')
  const request = JSON.parse(serialize(flowOf('all')))
  request.steps[0].completion = 'all'
  delete request.steps[0].editable
  expect(() => parse(JSON.stringify(request))).toThrow('request form')
})

test('#293 a policy change is structural (DF-5)', () => {
  const [change] = classifyChange(flowOf('all'), flowOf({ count: 2 }))
  expect(change).toMatchObject({ class: 'structural', path: '/steps/committee/completion' })
})

test('#293 "all" completes at the last approval, with one event for each decision (AS-7, WF-1)', () => {
  const run = new Run(flowOf('all'))
  const submitted = run.state.log[run.state.log.length - 1]
  expect(outboxOfEvent(submitted).map((entry) => entry.payload.to)).toEqual([LEE, ANA, JORDAN])
  expect(run.step).toMatchObject({
    state: 'unopened',
    completion: 'all',
    required: 3,
    decisions: [],
    pending: [LEE, ANA, JORDAN],
  })

  expect(run.try(LEE, 'approve', '  good  ').event?.type).toBe(STEP_DECIDED)
  expect(run.try(ANA).event?.type).toBe(STEP_DECIDED)
  expect(run.step).toMatchObject({ state: 'opened', pending: [JORDAN] })
  expect(run.instance.currentStep).toBe('committee')
  const last = run.try(JORDAN).event
  expect(last).toMatchObject({
    type: STEP_COMPLETED,
    actor: JORDAN,
    payload: { step: 'committee', outcome: 'approve', decision: true, currentStep: 'record' },
  })
  expect(run.instance.currentStep).toBe('record')
  expect(run.step).toMatchObject({ state: 'completed', required: 3, pending: [] })
  expect(run.step?.decisions?.map(({ actor, comment }) => [actor, comment])).toEqual([
    [LEE, 'good'],
    [ANA, undefined],
    [JORDAN, undefined],
  ])
  expect(timeline(run.state.log).filter((entry) => entry.outcome === 'approve')).toHaveLength(3)

  const schema = readFileSync(join(repo, 'schemas/events/step.decided@1.json'), 'utf8')
  const valid = new Ajv2020({ logger: false }).compile(JSON.parse(schema))
  for (const event of run.state.log.filter((one) => one.type === STEP_DECIDED)) {
    expect(valid(event.payload)).toBe(true)
  }
})

test('#293 a count completes at that number of approvals (AS-7)', () => {
  const run = new Run(flowOf({ count: 2 }))
  run.try(ANA)
  expect(run.try(LEE).event?.type).toBe(STEP_COMPLETED)
  expect(run.instance.currentStep).toBe('record')
  // The step is closed, so the third person has nothing to decide.
  expect(run.try(JORDAN).reason).toContain('one person completes this step')
})

test('#293 an outcome that does not approve closes the step at once (AS-7, WF-2)', () => {
  const run = new Run(flowOf('all'))
  run.try(LEE)
  expect(run.try(ANA, 'reject', 'too dear').event).toMatchObject({
    type: STEP_COMPLETED,
    payload: { outcome: 'reject', comment: 'too dear' },
  })
  expect(run.instance.currentStep).toBe('record')
  // With no `approve` listed, the first outcome is the one that counts.
  const named = new Run(flowOf('all', { outcomes: ['support', 'oppose'] }))
  expect(named.instance.rounds?.committee?.approves).toBe('support')
})

test('#293 a send back closes the round, and the step opens a new one (WF-3, AS-7)', () => {
  const run = new Run(flowOf('all'))
  run.try(LEE)
  const version = run.instance.version ?? 0
  const back = (actor: string) =>
    sendBack(run.instance, actor, 'request', 'add a budget', version, run.context, run.deps())
  expect(back(LEE).reason).toContain('already decided')
  expect(back(KIM).reason).toContain('not an assignee')
  run.add(back(ANA).operation)
  expect(run.instance).toMatchObject({ currentStep: 'request', submitted: false })
  expect(run.step?.decisions?.map((decision) => decision.outcome)).toEqual(['approve', 'send_back'])
  run.submit()
  expect(run.step).toMatchObject({ state: 'unopened', decisions: [], pending: [LEE, ANA, JORDAN] })
  // Lee's view is from the round before (I5).
  expect(run.try(LEE, 'approve', undefined, version).reason).toContain('stale')
})

test('#293 the engine refuses a claim, a completion, a second decision and a stranger (AS-7, AC-4, I8)', () => {
  const run = new Run(flowOf('all'))
  const version = run.instance.version ?? 0
  expect(claim(run.instance, LEE, version, run.deps()).reason).toContain('nothing to claim')
  const whole = complete(run.instance, LEE, 'approve', {}, version, run.context, run.deps())
  expect(whole.reason).toContain('step.decided@1')
  expect(run.try(KIM).reason).toContain('not an assignee')
  expect(run.try(LEE, 'send_back').reason).toContain('names the step')
  expect(run.try(LEE, 'maybe').reason).toContain('not an outcome')
  run.try(LEE)
  expect(run.try(LEE).reason).toContain('already decided')
  const bare = { ...run.context, grants: [] }
  const refused = decide(run.instance, ANA, 'approve', undefined, version, bare, run.deps())
  expect(refused.reason).toContain('lacks step.outcome:approve')
})

test('#293 the deciders are fixed when the instance enters the step (I13, ADR 0017)', () => {
  const run = new Run(flowOf('all'))
  run.resolve = resolverOf([LEE, KIM])
  const read = (actor: string) =>
    readInstance(
      actor,
      run.instance,
      { flow: SLUG, definition: run.definition, log: run.state.log, grants: [] },
      run.resolve
    )
  expect(read(KIM)).toBeUndefined()
  expect(read(ANA)).toMatchObject({ canDecide: true, canReassign: false })
  run.try(ANA)
  expect(read(ANA)?.canDecide).toBe(false)
  expect(read(SAM)?.canDecide).toBe(false)
})

test('#293 a decision comment follows the rule of the notes (VT-3, I8)', () => {
  const read = (extra: Record<string, unknown>) => {
    const run = new Run(flowOf('all', extra))
    run.try(ANA, 'approve', 'the budget is thin')
    return (actor: string, grants: readonly Grant[]) => {
      const context = { flow: SLUG, definition: run.definition, log: run.state.log, grants }
      const view = readInstance(actor, run.instance, context)
      return [view?.commentReaders, view?.tracker[1]?.decisions?.[0]?.comment]
    }
  }
  // The comment of a decision is part of it, so everybody on the request reads it (ADR 0021).
  const open = read({})
  expect(open(SAM, [])).toEqual([undefined, 'the budget is thin'])
  expect(open(LEE, DECIDER)).toEqual([undefined, 'the budget is thin'])
  const kept = read({ commentReaders: 'deciders' })
  expect(kept(SAM, [])).toEqual(['deciders', undefined])
  expect(kept(LEE, DECIDER)).toEqual(['deciders', 'the budget is thin'])
  expect(kept(ANA, [])).toEqual(['deciders', 'the budget is thin'])
})

test('#293 a person undoes their own decision while the step is open, under later ones too (WF-5)', () => {
  const run = new Run(flowOf('all'))
  const lee = run.try(LEE).event?.seq ?? 0
  const ana = run.try(ANA).event?.seq ?? 0
  const offered = undoableAction(run.instance, LEE, {
    flow: SLUG,
    definition: run.definition,
    log: run.state.log,
    grants: [],
  })
  expect(offered?.seq).toBe(lee)
  expect(run.undo(ANA, lee).reason).toContain('may not undo')
  expect(run.undo(LEE, lee).accepted).toBe(true)
  expect(run.step).toMatchObject({ pending: [LEE, JORDAN] })
  expect(run.step?.decisions?.map((decision) => decision.actor)).toEqual([ANA])
  // Lee decides again, and the last approval completes the step.
  run.try(LEE)
  const closing = run.try(JORDAN).event?.seq ?? 0
  expect(run.instance.currentStep).toBe('record')
  expect(run.undo(ANA, ana).reason).toContain('not the latest action')
  // The closing decision is undone as any completion is; the others stay.
  expect(run.undo(JORDAN, closing).accepted).toBe(true)
  expect(run.step).toMatchObject({ state: 'opened', pending: [JORDAN] })
  expect(run.undo(ANA, ana).accepted).toBe(true)
})

test('#293 too few people to meet the policy is Unroutable, and a reassign repairs it (I10, WF-5)', () => {
  for (const [completion, members] of [
    ['all', []],
    [{ count: 2 }, [LEE]],
  ] as const) {
    const run = new Run(flowOf(completion), members)
    expect(run.instance.queue).toBe(UNROUTABLE_QUEUE)
    const submitted = run.state.log[run.state.log.length - 1]
    const alert = outboxOfEvent(submitted).find((entry) => entry.operation === UNROUTABLE_ALERT)
    expect(alert?.payload.to).toBe(PRIYA)
    const context = { flow: SLUG, grants: OWNER }
    const version = run.instance.version ?? 0
    const added = reassign(run.instance, PRIYA, KIM, 'short', version, context, run.deps())
    run.add(added.operation)
    expect(instanceOf(run.state.log, ID)).toEqual(added.instance)
    expect(run.instance.queue).toBeUndefined()
    expect(run.instance.holder).toBeUndefined()
    for (const member of members) run.try(member)
    expect(run.try(KIM).event?.type).toBe(STEP_COMPLETED)
  }
})

test('#293 a reassign replaces a person who has not decided, and nobody else (WF-5, AS-7)', () => {
  const run = new Run(flowOf('all'))
  run.try(LEE)
  const move = (to: string, from?: string) => {
    const context = { flow: SLUG, grants: OWNER }
    const version = run.instance.version ?? 0
    return reassign(run.instance, PRIYA, to, 'on leave', version, context, run.deps(), from)
  }
  expect(move(KIM, LEE).reason).toContain('already decided')
  expect(move(KIM, 'user:nobody').reason).toContain('does not decide')
  expect(move(ANA).reason).toContain('already decides')
  const event = run.add(move(KIM, JORDAN).operation)
  expect(outboxOfEvent(event)).toMatchObject([
    { operation: ASSIGNMENT_EMAIL, payload: { to: KIM } },
  ])
  expect(run.step).toMatchObject({ required: 3, pending: [ANA, KIM] })
  expect(run.try(JORDAN).reason).toContain('not an assignee')
})

test('#293 a deprovisioned decider leaves the set, and a met policy completes the step (ID-5, I10)', () => {
  const leave = (run: Run, person: string) => {
    const result = deprovision(person, () => [], [run.instance], run.many(), {
      contextOf: () => run.context,
    })
    for (const operation of result.removals ?? []) run.add(operation)
    expect(instanceOf(run.state.log, ID)).toEqual(result.instances[0])
    return result
  }
  const run = new Run(flowOf('all'))
  run.try(LEE)
  leave(run, ANA)
  expect(run.step).toMatchObject({ required: 2, pending: [JORDAN] })
  // Lee's approval stands after he is gone.
  leave(run, LEE)
  expect(run.step).toMatchObject({ required: 2, pending: [JORDAN] })
  leave(run, JORDAN)
  expect(run.instance.currentStep).toBe('record')
  const last = run.state.log[run.state.log.length - 1]
  expect(last).toMatchObject({ type: STEP_COMPLETED, actor: 'system:directory' })
  expect(run.step?.decisions?.map((decision) => decision.actor)).toEqual([LEE])

  const short = new Run(flowOf({ count: 2 }), [LEE, ANA])
  leave(short, ANA)
  expect(short.count(DECIDER_REMOVED)).toBe(1)
  expect(short.instance.queue).toBe(UNROUTABLE_QUEUE)
  const removal = short.state.log[short.state.log.length - 1]
  expect(outboxOfEvent(removal)).toMatchObject([
    { operation: UNROUTABLE_ALERT, payload: { to: PRIYA } },
  ])
  const schema = readFileSync(join(repo, 'schemas/events/step.decider-removed@1.json'), 'utf8')
  expect(new Ajv2020({ logger: false }).validate(JSON.parse(schema), removal.payload)).toBe(true)
  // Nobody is never "all".
  const empty = new Run(flowOf('all'), [LEE])
  leave(empty, LEE)
  expect(empty.instance).toMatchObject({ currentStep: 'committee', queue: UNROUTABLE_QUEUE })
})

test('#293 an escalation adds deciders, and "all" then includes them (SE-4, AS-7)', () => {
  const fired = (run: Run) =>
    run.add({
      id: 'timer:1',
      type: TIMER_FIRED,
      at: 50_000,
      payload: {
        instanceId: ID,
        step: 'committee',
        kind: 'escalation',
        assignees: [{ step: 'committee', target: { user: KIM }, members: [KIM] }],
      },
    })
  const all = new Run(flowOf('all'))
  fired(all)
  expect(all.step).toMatchObject({ required: 4, pending: [LEE, ANA, JORDAN, KIM] })
  const two = new Run(flowOf({ count: 2 }))
  fired(two)
  two.try(LEE)
  expect(two.try(KIM).event?.type).toBe(STEP_COMPLETED)
})

test('#293 the timers write to those who have not decided, one email each (SE-3, SE-4, I3)', () => {
  const run = new Run(flowOf('all'))
  run.try(ANA)
  const timers = {
    instance: ID,
    since: 0,
    reminderInterval: 1000,
    deadline: 2000,
    escalationTargets: [],
  }
  const reminders = dueReminders(run.instance, timers, 1000)
  expect(reminders.map((entry) => entry.payload.to)).toEqual([LEE, JORDAN])
  expect(new Set(reminders.map((entry) => entry.payload.rule)).size).toBe(2)
  expect(dueEscalation(run.instance, timers, 2000)).toBeDefined()
})

test('#293 a withdraw keeps the decisions for its undo and tells everyone who waited (WF-4, WF-5)', () => {
  const run = new Run(flowOf('all'))
  run.try(LEE)
  const event = run.add(withdraw(run.instance, SAM, 'not needed', run.deps()).operation)
  expect(outboxOfEvent(event).map((entry) => entry.payload.to)).toEqual([ANA, JORDAN])
  expect(currentRound(run.instance)).toBeUndefined()
  expect(run.try(ANA).reason).toContain('no current step')
})

test('#293 a dry run names the policy and who must decide (DR-1, I7)', () => {
  const rehearse = (members: readonly string[]) =>
    dryRun({
      definition: flowOf({ count: 2 }, { reminderMinutes: 10 }),
      data: {},
      actor: SAM,
      resolve: resolverOf(members),
      now: 0,
      advanceMs: 600_000,
    })
  const result = rehearse([LEE, ANA])
  expect(result.completions).toEqual([
    {
      step: 'committee',
      completion: { count: 2 },
      required: 2,
      deciders: [LEE, ANA],
      unroutable: false,
    },
  ])
  expect(result.intents.map((entry) => entry.payload.to)).toEqual([LEE, ANA, LEE, ANA])
  expect(rehearse([LEE]).completions?.[0]?.unroutable).toBe(true)
})

// Random runs against a small model of AS-7 that shares no code with the engine:
// who must decide, who decided what, and whether the step is open.
type Model = {
  deciders: Set<string>
  readonly decided: Map<string, string>
  open: boolean
  /** Who closed the step with a decision of their own, which they may take back. */
  closer?: string
}

function modelIsMet(model: Model, completion: StepCompletion): boolean {
  const approvals = [...model.decided.values()].filter((outcome) => outcome === 'approve').length
  const everyone = new Set([...model.deciders, ...model.decided.keys()]).size
  const required = typeof completion === 'object' ? completion.count : everyone
  return required > 0 && approvals >= required
}

test('#293 random decisions, undos, reassigns and departures agree with a model (AS-7, I4, I5, WF-5)', () => {
  let seed = 7
  const random = (below: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) * below)
  }
  const people = [LEE, ANA, JORDAN, KIM, 'user:max', 'user:noor']
  const reached = new Set<string>()
  for (let round = 0; round < 250; round += 1) {
    const completion = (['all', { count: 1 }, { count: 2 }, { count: 3 }] as const)[random(4)]
    const members = people.slice(0, 1 + random(4))
    const run = new Run(flowOf(completion ?? 'all'), members)
    const model: Model = { deciders: new Set(members), decided: new Map(), open: true }
    for (let turn = 0; turn < 14; turn += 1) {
      const person = people[random(people.length)] ?? LEE
      const other = people[random(people.length)] ?? LEE
      const action = ['decide', 'decide', 'decide', 'undo', 'reassign', 'leave'][random(6)] ?? ''
      const what = `round ${round}, turn ${turn}: ${action} ${person} ${other}`
      if (action === 'decide') {
        const outcome = random(8) === 0 ? 'reject' : 'approve'
        const may = model.open && model.deciders.has(person) && !model.decided.has(person)
        expect(run.try(person, outcome).event !== undefined, what).toBe(may)
        if (!may) continue
        model.decided.set(person, outcome)
        if (outcome === 'reject' || modelIsMet(model, completion ?? 'all')) {
          model.open = false
          model.closer = person
        }
      } else if (action === 'undo') {
        const own = run.state.log.findLast(
          (event) => event.actor === person && [STEP_DECIDED, STEP_COMPLETED].includes(event.type)
        )
        const may = model.open ? model.decided.has(person) : model.closer === person
        const taken = own !== undefined && run.undo(person, own.seq).operation !== undefined
        expect(taken, what).toBe(may)
        if (!may) continue
        model.decided.delete(person)
        model.open = true
        model.closer = undefined
      } else if (action === 'reassign') {
        const from = random(2) === 0 ? undefined : other
        const taken = model.deciders.has(person) || model.decided.has(person)
        const gone = from === undefined || (model.deciders.has(from) && !model.decided.has(from))
        const may = model.open && !taken && gone
        const result = reassign(
          run.instance,
          PRIYA,
          person,
          'a change',
          run.instance.version ?? 0,
          { flow: SLUG, grants: OWNER },
          run.deps(),
          from
        )
        if (model.open) expect(result.accepted, what).toBe(may)
        if (!model.open || !may) continue
        run.add(result.operation)
        if (from !== undefined) model.deciders.delete(from)
        model.deciders.add(person)
      } else {
        if (!model.open) continue
        const result = deprovision(person, () => [], [run.instance], run.many(), {
          contextOf: () => run.context,
        })
        for (const operation of result.removals ?? []) run.add(operation)
        if (!model.deciders.delete(person)) continue
        if (modelIsMet(model, completion ?? 'all')) model.open = false
      }
      reached.add(`${action} ${model.open ? 'open' : 'closed'}`)
      expect(run.instance.currentStep, what).toBe(model.open ? 'committee' : 'record')
      if (!model.open) continue
      const held = currentRound(run.instance)
      expect([...(held?.deciders ?? [])].sort(), what).toEqual([...model.deciders].sort())
      expect(
        Object.fromEntries((held?.decisions ?? []).map(({ actor, outcome }) => [actor, outcome])),
        what
      ).toEqual(Object.fromEntries(model.decided))
    }
    // However it went, no more closings stand than one.
    const undone = new Set(run.state.log.map((event) => event.payload.eventId))
    const closings = run.state.log.filter(
      (event) =>
        event.type === STEP_COMPLETED &&
        event.payload.step === 'committee' &&
        !undone.has(event.seq)
    )
    expect(closings.length).toBe(model.open ? 0 : 1)
  }
  expect([...reached].sort()).toEqual([
    'decide closed',
    'decide open',
    'leave closed',
    'leave open',
    'reassign open',
    'undo open',
  ])
})
