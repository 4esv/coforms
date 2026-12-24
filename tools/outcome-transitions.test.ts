import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import {
  COMPLETED_NOTIFICATION,
  claim,
  complete,
  ENDED_NOTIFICATION,
  STEP_COMPLETED,
} from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { type BoardInstance, boardRow, countRows, flowBoard } from '../engine/board.js'
import { decide, removeDecider } from '../engine/decide.js'
import { type FlowDefinition, parse, serialize } from '../engine/definition.js'
import { dryRun } from '../engine/dryrun.js'
import { classifyChange } from '../engine/edit.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf, readInstance } from '../engine/instances.js'
import type { Operation, OperationDeps } from '../engine/operation.js'
import { outboxOfEvent } from '../engine/outbox.js'
import type { TargetResolver } from '../engine/routing.js'
import { STEP_SENT_BACK } from '../engine/sendBack.js'
import { startInstance, submitInstance } from '../engine/submission.js'
import { timeline } from '../engine/timeline.js'
import { trackerOf } from '../engine/tracker.js'
import { type Transitions, transitionWarnings } from '../engine/transitions.js'
import { undoAction } from '../engine/undo.js'
import { renderMail } from '../server/mail.js'

const SITE = { publicUrl: 'https://forms.test', timeZone: 'UTC', now: 0 }

// S18, WF-1, WF-2, WF-3, ADR 0018: an outcome says where the submission goes.

const repo = join(import.meta.dirname, '..')
const SAM = 'user:sam'
const LEE = 'user:lee'
const ANA = 'user:ana'
const SLUG = 'purchase'
const ID = 'inst-1'
const OUTCOMES = ['approve', 'reject', 'escalate', 'revise', 'send_back']
const ANYONE: readonly Grant[] = [...OUTCOMES, 'file'].map((name) => ({
  principal: 'anyone',
  scopes: [`step.outcome:${name}`],
  resource: `flow:${SLUG}`,
}))
const REJECTED: Transitions = { reject: { end: 'rejected' } }

type StepSetting = Readonly<Record<string, unknown>>

/** The request form, then lead, finance, legal and record, with the settings of some of them. */
function flowOf(settings: Readonly<Record<string, StepSetting>> = {}): FlowDefinition {
  const step = (key: string) => ({
    key,
    targets: [{ user: LEE }],
    outcomes: OUTCOMES,
    ...settings[key],
  })
  const request = {
    key: 'request',
    targets: [{ starter: 'starter' }],
    fields: [{ key: 'total', control: 'number' }],
    editable: ['total'],
    ...settings.request,
  }
  const steps = [request, step('lead'), step('finance'), step('legal'), step('record')]
  return parse(JSON.stringify({ schemaVersion: 2, steps }))
}

const resolve: TargetResolver = (target) => {
  if ('user' in target) return [target.user]
  if ('team' in target) return [LEE, ANA]
  return 'starter' in target ? [SAM] : []
}

/** One run on a log. Every accepted operation is folded back and compared with what the write answered (I4). */
class Run {
  state: State = emptyState
  private n = 0
  readonly definition: FlowDefinition

  constructor(definition: FlowDefinition, total = 10) {
    this.definition = definition
    const pushed = push(createFlow(SLUG), definition, this.deps(), LEE)
    const released = publish(pushed.flow, this.deps(), LEE)
    this.add(pushed.operation)
    this.add(released.operation)
    const flow = { slug: SLUG, versions: released.flow.versions }
    this.add(startInstance(flow, ID, { total }, SAM, this.deps(), resolve).operation)
    this.submit()
  }

  deps(): OperationDeps {
    this.n += 1
    const n = this.n
    return { clock: () => n * 1000, ids: () => `op-${n}` }
  }

  add(operation: Operation | undefined) {
    if (operation === undefined) throw new Error('the engine refused')
    this.state = apply(operation, this.state)
    return this.state.log[this.state.log.length - 1]
  }

  get instance() {
    const instance = instanceOf(this.state.log, ID)
    if (instance === undefined) throw new Error('no instance')
    return instance
  }

  get context() {
    const { definition } = this
    return { flow: SLUG, definition, grants: ANYONE, resolve, owner: LEE }
  }

  get version(): number {
    return this.instance.version ?? 0
  }

  get tracker() {
    return trackerOf(this.instance, this.definition, this.state.log)
  }

  submit() {
    const context = { flow: SLUG, definition: this.definition, resolve, owner: LEE }
    this.add(submitInstance(this.instance, SAM, {}, this.version, context, this.deps()).operation)
  }

  /** Claim the current step and choose an outcome. */
  choose(outcome: string, comment?: string) {
    if (this.instance.holder !== LEE) {
      this.add(claim(this.instance, LEE, this.version, this.deps()).operation)
    }
    const { instance, context, version } = this
    const result = complete(instance, LEE, outcome, {}, version, context, this.deps(), comment)
    return this.record(result)
  }

  decide(actor: string, outcome: string, comment?: string) {
    const { instance, context, version } = this
    return this.record(decide(instance, actor, outcome, comment, version, context, this.deps()))
  }

  private record(result: ReturnType<typeof complete>) {
    if (result.operation === undefined) return { event: undefined, reason: result.reason }
    const event = this.add(result.operation)
    expect(this.instance).toMatchObject(JSON.parse(JSON.stringify(result.instance)))
    return { event, reason: undefined }
  }

  read(actor: string, grants: readonly Grant[] = []) {
    const { log } = this.state
    return readInstance(actor, this.instance, {
      flow: SLUG,
      definition: this.definition,
      log,
      grants,
    })
  }

  row() {
    const instance: BoardInstance = { ...this.instance, flow: SLUG }
    return boardRow(instance, { definition: this.definition, log: this.state.log, now: 99_000 })
  }
}

test('ADR 0018: the reader takes transitions and writes them back in the order of the outcomes (WF-2, I9)', () => {
  const transitions = {
    revise: { to: 'lead' },
    escalate: { comment: 'required', to: 'record' },
    approve: { next: true },
    reject: { comment: 'required', end: 'rejected' },
  }
  const file = serialize(flowOf({ finance: { transitions } }))
  expect(serialize(parse(file))).toBe(file)
  const finance = JSON.parse(file).steps[2]
  expect(Object.keys(finance.transitions)).toEqual(['approve', 'reject', 'escalate', 'revise'])
  expect(Object.keys(finance.transitions.reject)).toEqual(['end', 'comment'])
  // An empty map says nothing, so the file has none.
  expect(serialize(flowOf({ finance: { transitions: {} } }))).toBe(serialize(flowOf()))
  const schema = JSON.parse(readFileSync(join(repo, 'schemas/flow/v2.json'), 'utf8'))
  const valid = new Ajv2020({ logger: false }).compile(schema)
  expect(valid(JSON.parse(file))).toBe(true)
  for (const wrong of [{}, { next: false }, { to: 'lead', end: 'x' }, { end: 'Rejected' }, 'end']) {
    const document = JSON.parse(file)
    document.steps[2].transitions.reject = wrong
    expect(valid(document), JSON.stringify(wrong)).toBe(false)
    expect(() => parse(JSON.stringify(document)), JSON.stringify(wrong)).toThrow('WF-2')
  }
})

test('ADR 0018: a push refuses a transition that cannot work and names it (WF-2)', () => {
  const refused = (settings: Parameters<typeof flowOf>[0]) => {
    try {
      flowOf(settings)
    } catch (error) {
      return String(error)
    }
    return 'accepted'
  }
  const finance = (transitions: unknown, more: StepSetting = {}) =>
    refused({ finance: { transitions, ...more } })
  expect(finance({ approve: { to: 'nobody' } })).toContain('does not have: nobody')
  expect(finance({ approve: { to: 'finance' } })).toContain('back to the step itself')
  expect(finance({ waive: { end: 'waived' } })).toContain('does not list it')
  expect(finance(REJECTED, { outcomes: undefined })).toContain('does not list it')
  expect(finance({ send_back: { to: 'lead' } })).toContain('the person names the step')
  expect(
    refused({ request: { outcomes: ['submit'], transitions: { submit: { next: true } } } })
  ).toContain('request form')
  // A loop that cannot end: record only leads back, so nothing before it ends either.
  const loop = { outcomes: ['redo'], transitions: { redo: { to: 'lead' } } }
  expect(refused({ record: loop })).toContain('could never finish')
  // One way out, anywhere on the loop, is enough.
  expect(refused({ record: loop, lead: { transitions: REJECTED } })).toBe('accepted')
  // The approval of a group step cannot lead back, because nobody may be there to say why.
  const group = { completion: 'all', transitions: { approve: { to: 'lead' } } }
  expect(refused({ finance: group })).toContain('AS-7')
})

test('ADR 0018: a change is structural and names the outcome (DF-5, DF-6)', () => {
  const changes = classifyChange(flowOf(), flowOf({ finance: { transitions: REJECTED } }))
  expect(changes).toEqual([
    {
      class: 'structural',
      message: 'where the outcome reject of step finance leads was added',
      path: '/steps/finance/transitions/reject',
      after: { end: 'rejected' },
    },
  ])
})

test('ADR 0018: a reject with no entry walks on as before, and validate warns (DF-2, WF-2)', () => {
  const run = new Run(flowOf())
  run.choose('reject')
  expect(run.instance.currentStep).toBe('finance')
  const warnings = transitionWarnings(flowOf({ finance: { transitions: REJECTED } }))
  expect(warnings).toHaveLength(3)
  expect(warnings[0]).toContain('step lead: a rejected submission goes on to step finance')
  expect(warnings[2]).toContain('step record: a rejected submission ends as completed')
  const meant = { transitions: { reject: { next: true } } }
  const all = { lead: meant, finance: meant, legal: meant, record: meant }
  expect(transitionWarnings(flowOf(all))).toEqual([])
})

test('ADR 0018: an end closes the instance at once with its result, who and why (WF-2, SE-2, VT-3)', () => {
  const transitions = { reject: { end: 'rejected', comment: 'required' } }
  const run = new Run(flowOf({ finance: { transitions } }))
  run.choose('approve')
  expect(run.choose('reject', '  ').reason).toContain('reject needs a comment')
  const { event } = run.choose('reject', ' Over budget ')
  expect(event).toMatchObject({
    type: STEP_COMPLETED,
    payload: { outcome: 'reject', comment: 'Over budget', done: true, result: 'rejected' },
  })
  if (event === undefined) throw new Error('no event')
  const schema = readFileSync(join(repo, 'schemas/events/step.completed@1.json'), 'utf8')
  const valid = new Ajv2020({ logger: false }).compile(JSON.parse(schema))
  for (const one of run.state.log.filter(({ type }) => type === STEP_COMPLETED)) {
    expect(valid(JSON.parse(JSON.stringify(one.payload))), JSON.stringify(valid.errors)).toBe(true)
  }
  expect(run.instance).toMatchObject({ done: true, result: 'rejected' })
  expect(run.instance.currentStep).toBeUndefined()
  expect(run.tracker.map((step) => step.state)).toEqual([
    'completed',
    'completed',
    'completed',
    'not-reached',
    'not-reached',
  ])
  // The starter holds no scope of the step and still reads the reason.
  const view = run.read(SAM)
  expect(view?.status).toMatchObject({ state: 'done', result: 'rejected', step: 3, totalSteps: 5 })
  expect(view?.ended).toMatchObject({
    result: 'rejected',
    step: 'finance',
    outcome: 'reject',
    by: LEE,
    comment: 'Over budget',
  })
  const entries = timeline(run.state.log)
  expect(entries[entries.length - 1]).toMatchObject({ outcome: 'reject', result: 'rejected' })
  const [message] = outboxOfEvent(event)
  expect(message).toMatchObject({ operation: ENDED_NOTIFICATION, payload: { to: SAM } })
  const mail = renderMail(
    {
      id: 'm',
      effect: ENDED_NOTIFICATION,
      payload: message?.payload ?? {},
      recipient: 's@x.test',
      facts: { form: 'Purchase', actor: 'Lee Okafor' },
    },
    SITE
  )
  expect(mail.subject).toBe('Rejected: Purchase')
  expect(mail.text).toContain('Lee Okafor rejected your request at Finance.')
  expect(mail.text).toContain('Over budget')
})

test('SE-2: the starter hears that the last step is done, and what was said', () => {
  const run = new Run(flowOf())
  for (const step of ['lead', 'finance', 'legal']) {
    const { event } = run.choose('approve')
    const effects = (event === undefined ? [] : outboxOfEvent(event)).map(
      (entry) => entry.operation
    )
    expect(effects, step).not.toContain(COMPLETED_NOTIFICATION)
  }
  const { event } = run.choose('approve', 'Filed under 2027')
  const payload = {
    to: SAM,
    step: 'record',
    outcome: 'approve',
    actor: LEE,
    comment: 'Filed under 2027',
  }
  if (event === undefined) throw new Error('the engine refused')
  expect(outboxOfEvent(event)).toMatchObject([{ operation: COMPLETED_NOTIFICATION, payload }])
  const entry = { id: 'm', effect: COMPLETED_NOTIFICATION, payload, recipient: 's@x.test' }
  const facts = { form: 'Purchase', actor: 'Lee Okafor' }
  const mail = renderMail({ ...entry, facts }, SITE)
  expect(mail.subject).toBe('Completed: Purchase')
  expect(mail.text).toContain(
    'Your request is complete. Lee Okafor finished the last step, Record.'
  )
  expect(mail.text).toContain('> Filed under 2027')
  expect(mail.text).toContain('Outcome: Approved')
})

test('SE-2: a starter who does the last step alone gets no message about it', () => {
  const back = { targets: [{ starter: 'starter' }] }
  const run = new Run(flowOf({ record: back }))
  for (let step = 0; step < 3; step += 1) run.choose('approve')
  run.add(claim(run.instance, SAM, run.version, run.deps()).operation)
  const { instance, context, version } = run
  const event = run.add(
    complete(instance, SAM, 'approve', {}, version, context, run.deps()).operation
  )
  expect(run.instance.done).toBe(true)
  expect(event === undefined ? undefined : outboxOfEvent(event)).toEqual([])
})

test('WF-2: a scope does not add an outcome that the step does not list', () => {
  const run = new Run(flowOf({ lead: { outcomes: ['approve', 'reject'] } }))
  const { event, reason } = run.choose('escalate')
  expect(event).toBeUndefined()
  expect(reason).toBe('step lead: escalate is not an outcome of the step (WF-2)')
  expect(run.choose('approve').event).toBeDefined()
})

test('ADR 0018: a rejection needs no answers, and the values it carries are still checked (FM-4)', () => {
  const fields = [
    { key: 'code', control: 'text', required: true },
    { key: 'amount', control: 'number' },
  ]
  const lead = { fields, editable: ['code', 'amount'] }
  const run = new Run(flowOf({ lead: { ...lead, transitions: REJECTED } }))
  expect(run.choose('approve').reason).toContain('code is required')
  const wrong = { amount: 'many' }
  const { instance, context, version } = run
  const refused = complete(instance, LEE, 'reject', wrong, version, context, run.deps())
  expect(refused.errors?.map((error) => error.path)).toEqual(['amount'])
  expect(run.choose('reject').event?.payload.result).toBe('rejected')
  // Without the transition a reject goes on, so it is an answer like any other (DF-2).
  expect(new Run(flowOf({ lead })).choose('reject').reason).toContain('code is required')
})

test('ADR 0018: the board counts a rejected submission apart from the finished ones (VT-7)', () => {
  const rejected = new Run(flowOf({ lead: { transitions: REJECTED } }))
  rejected.choose('reject')
  const waived = new Run(flowOf({ lead: { transitions: { approve: { end: 'waived' } } } }))
  waived.choose('approve')
  const rows = [rejected.row(), waived.row()]
  expect(rows.map((row) => [row.state, row.result, row.stepIndex])).toEqual([
    ['done', 'rejected', 2],
    ['done', 'waived', 2],
  ])
  expect(countRows(rows)).toMatchObject({ all: 2, done: 1, rejected: 1 })
  expect(flowBoard(waived.definition, rows, [], 99_000).totals).toMatchObject({
    done: 1,
    rejected: 1,
  })
})

test('ADR 0018: a later step is entered at once, and the steps between are passed over (WF-1, VT-2)', () => {
  const transitions = { escalate: { to: 'record' } }
  const run = new Run(flowOf({ lead: { transitions } }))
  const { event } = run.choose('escalate')
  expect(event?.payload.skipped).toEqual([
    { step: 'finance', outcome: 'escalate' },
    { step: 'legal', outcome: 'escalate' },
  ])
  expect(run.instance.currentStep).toBe('record')
  expect(run.tracker[2]).toMatchObject({ state: 'skipped', outcome: 'escalate' })
  expect(run.tracker[2]?.condition).toBeUndefined()
  expect(run.read(SAM)?.status.skipped).toHaveLength(2)

  // A person chose the step, so no skip condition is read, not even its own.
  const small = { '<': [{ var: 'total' }, 50] }
  const skips = { lead: { transitions: { escalate: { to: 'legal' } } }, legal: { skipWhen: small } }
  const on = new Run(flowOf({ ...skips, finance: { skipWhen: small } }))
  expect(on.choose('escalate').event?.payload).toMatchObject({
    currentStep: 'legal',
    skipped: [{ step: 'finance', outcome: 'escalate' }],
  })
})

test('ADR 0018: an earlier step makes the outcome a send back with its rules (WF-3)', () => {
  const run = new Run(flowOf({ finance: { transitions: { revise: { to: 'request' } } } }))
  run.choose('approve')
  expect(run.choose('revise').reason).toContain('needs a comment')
  expect(run.choose('revise', 'Split the order').event).toMatchObject({
    type: STEP_SENT_BACK,
    payload: { from: 'finance', to: 'request', outcome: 'revise', revision: 2 },
  })
  expect(run.instance).toMatchObject({ currentStep: 'request', submitted: false })
  expect(run.read(SAM)?.notes).toEqual([
    { step: 'request', from: 'finance', actor: LEE, comment: 'Split the order' },
  ])
  run.submit()
  expect(run.instance.currentStep).toBe('lead')
})

test('ADR 0018: a group step takes the transition of the decision that closes it (AS-7, ADR 0017)', () => {
  const people = { targets: [{ team: 'committee' }], completion: 'all' }
  const transitions = {
    approve: { end: 'accepted' },
    reject: { end: 'rejected', comment: 'required' },
    revise: { to: 'request' },
  }
  const committee = flowOf({ lead: { ...people, transitions } })
  const no = new Run(committee)
  expect(no.decide(LEE, 'reject').reason).toContain('needs a comment')
  no.decide(ANA, 'reject', 'Not this year')
  expect(no.instance).toMatchObject({ done: true, result: 'rejected' })

  const yes = new Run(committee)
  yes.decide(LEE, 'approve')
  expect(yes.instance.result).toBeUndefined()
  // Ana leaves the directory, so the approvals that are left meet the policy.
  const left = removeDecider(yes.instance, ANA, 'gone', 'system', yes.context, yes.deps())
  for (const [index, operation] of (left?.operations ?? []).entries()) {
    yes.add({ ...operation, id: `gone-${index}` })
  }
  expect(yes.instance).toMatchObject({ done: true, result: 'accepted' })

  const back = new Run(committee)
  back.decide(LEE, 'approve')
  expect(back.decide(ANA, 'revise', 'Add a quote').event?.type).toBe(STEP_SENT_BACK)
  expect(back.instance.rounds?.lead?.decisions.map((one) => one.outcome)).toEqual([
    'approve',
    'revise',
  ])
})

test('ADR 0018: an undo takes the end back (WF-5, I4)', () => {
  const run = new Run(flowOf({ lead: { transitions: REJECTED } }))
  const seq = run.choose('reject').event?.seq ?? 0
  const context = {
    flow: SLUG,
    definition: run.definition,
    log: run.state.log,
    grants: [],
    now: 50_000,
    undoPeriod: 3_600_000,
  }
  const undone = undoAction(run.instance, LEE, seq, 'wrong one', run.version, context, run.deps())
  run.add(undone.operation)
  expect(run.instance).toMatchObject({ currentStep: 'lead', holder: LEE })
  expect(run.instance.done).not.toBe(true)
  expect(run.instance.result).toBeUndefined()
  expect(run.read(SAM)?.ended).toBeUndefined()
  expect(run.row()).toMatchObject({ state: 'in-progress' })
})

test('ADR 0018: a dry run shows where each outcome leads, and a live run agrees (DR-1, I7)', () => {
  const definition = flowOf({
    lead: { transitions: { escalate: { to: 'record' }, ...REJECTED } },
    finance: { transitions: { approve: { to: 'record' }, revise: { to: 'request' } } },
    record: { outcomes: ['file'] },
  })
  const dry = dryRun({ definition, data: { total: 10 }, actor: SAM, resolve, now: 0 })
  expect(dry.route.active).toEqual(['request', 'lead', 'finance', 'record'])
  expect(dry.route.skipped).toEqual([{ step: 'legal', outcome: 'approve' }])
  expect(dry.outcomes).toEqual([
    { step: 'lead', outcome: 'approve', to: 'finance' },
    { step: 'lead', outcome: 'reject', end: 'rejected' },
    { step: 'lead', outcome: 'escalate', to: 'record' },
    { step: 'lead', outcome: 'revise', to: 'finance' },
    { step: 'finance', outcome: 'approve', to: 'record' },
    { step: 'finance', outcome: 'reject', to: 'legal' },
    { step: 'finance', outcome: 'escalate', to: 'legal' },
    { step: 'finance', outcome: 'revise', to: 'request', back: true, comment: 'required' },
    { step: 'record', outcome: 'file', end: 'done' },
  ])
  for (const { step, outcome, to, end } of dry.outcomes ?? []) {
    const live = new Run(definition)
    while (live.instance.currentStep !== step) live.choose('approve')
    live.choose(outcome, 'why')
    expect(live.instance.currentStep, `${step} ${outcome}`).toBe(to)
    if (end !== undefined) expect(live.instance.result ?? 'done').toBe(end)
  }
})
