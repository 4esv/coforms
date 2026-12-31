import { expect, test } from 'vitest'
import { absencesOf, awayAt } from '../engine/absence.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { dryRun } from '../engine/dryrun.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { currentRound, pendingOf } from '../engine/group.js'
import {
  type InstanceView,
  instanceOf,
  type ProjectedInstance,
  readInstance,
} from '../engine/instances.js'
import { deprovision } from '../engine/membership.js'
import type { ActorId, Event, Log } from '../engine/operation.js'
import { outboxOfEvent } from '../engine/outbox.js'
import { decidedFor, periodEnded, periodStarted, standInGone } from '../engine/period.js'
import { readableEvents } from '../engine/readable.js'
import { withStanding } from '../engine/standing.js'
import { timeline } from '../engine/timeline.js'
import { trackerOf } from '../engine/tracker.js'
import { startOfDay } from '../server/days.js'
import { grantsFor, resolveClientOperation, resolverFor, standInRights } from '../server/intents.js'

// Issue #318, S21, AS-8, ADR 0038: a person is away, and another one stands in.
// The tests post the intents that a client posts, on one log and one clock.

const DANA = 'user:dana'
const SAM = 'user:sam'
const OKAFOR = 'user:okafor'
const LIN = 'user:lin'
const LEE = 'user:lee'
const ANA = 'user:ana'
const SLUG = 'overload'
const ID = 'inst-1'
const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOON = Date.UTC(2026, 6, 1, 12)
const ZONE = 'America/New_York'

const FIELDS = [
  { key: 'summary', control: 'text' },
  { key: 'secret', control: 'text' },
]

/** A request form, a step for one named person, and a step after it. */
function formOf(step: object, after?: object): FlowDefinition {
  return parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: FIELDS,
          editable: ['summary', 'secret'],
        },
        { key: 'advisor', outcomes: ['approve', 'reject', 'send_back'], ...step },
        ...(after === undefined ? [] : [{ key: 'last', outcomes: ['approve'], ...after }]),
      ],
    })
  )
}

const BY_NAME = formOf({
  targets: [{ user: OKAFOR }],
  fields: [
    { key: 'summary', control: 'text' },
    { key: 'verdict', control: 'text', required: true },
    { key: 'mark', control: 'signature', required: true },
  ],
  editable: ['verdict', 'mark'],
})
const PLAIN = formOf({ targets: [{ user: OKAFOR }] })

const outcomes = (principal: ActorId): Grant => ({
  principal,
  scopes: ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back'],
  resource: `flow:${SLUG}`,
})
const GRANTS: readonly Grant[] = [
  { principal: DANA, scopes: ['org.grants'], resource: 'org' },
  { principal: DANA, scopes: ['task.reassign'], resource: `flow:${SLUG}` },
  { principal: '*all', scopes: ['instance.start'], resource: `flow:${SLUG}` },
  outcomes(OKAFOR),
]

/** The event of an intent, or its refusal. */
type Posted = Event | { readonly status: number; readonly error: string }

/** One log that people act on, with the clock of the server. */
function world(
  definition: FlowDefinition,
  options: { readonly grants?: readonly Grant[]; readonly starter?: ActorId } = {}
) {
  const starter = options.starter ?? SAM
  const grants = [...GRANTS, ...(options.grants ?? [])]
  let state: State = emptyState
  let count = 0
  const id = () => `op-${++count}`
  const deps = { clock: () => 0, ids: id }
  const pushed = push(createFlow(SLUG), definition, deps, DANA)
  state = apply(pushed.operation, state)
  state = apply(publish(pushed.flow, deps, DANA).operation, state)
  for (const grant of grants) {
    state = apply(
      {
        id: id(),
        type: 'config.grant.changed@1',
        at: 0,
        actor: DANA,
        payload: { ...grant, principal: grant.principal === '*all' ? starter : grant.principal },
      },
      state
    )
  }
  const held = {
    now: NOON,
    log: (): Log => state.log,
    append: (operation: Parameters<typeof apply>[0]): void => {
      state = apply(operation, state)
    },
    /** Post one intent as a person, and answer the event or the refusal. */
    post(actor: ActorId, type: string, payload: object): Posted {
      const at = held.now
      const { log } = state
      const result = resolveClientOperation(
        {
          log,
          principal: { id: actor, groups: [] },
          grants: grantsFor(log, { id: actor, groups: [] }),
          resolver: (who, data) =>
            resolverFor(who, data, new Map([['office', [LEE, ANA]]]), new Map()),
          now: () => at,
          timeZone: ZONE,
        },
        { id: id(), type, at, actor, payload }
      )
      if ('error' in result) return result
      state = apply(result.operation, state)
      return state.log.at(-1) as Event
    },
    ok(actor: ActorId, type: string, payload: object): Event {
      const result = held.post(actor, type, payload)
      if ('error' in result) throw new Error(`${result.status} ${result.error}`)
      return result as Event
    },
    version: (): number => instanceOf(state.log, ID)?.version ?? 0,
    act: (actor: ActorId, type: string, more: object = {}): Posted =>
      held.post(actor, type, { instanceId: ID, version: held.version(), ...more }),
    claim: (actor: ActorId): Posted =>
      held.post(actor, 'step.claimed@1', { instanceId: ID, expectedVersion: held.version() }),
    submit(
      values: object = { summary: 'three more credits', secret: 'only for the reader' }
    ): void {
      held.ok(starter, 'instance.started@1', { flow: SLUG, instanceId: ID, values })
      held.ok(starter, 'instance.submitted@1', { instanceId: ID, version: 0, values: {} })
    },
    away(person: ActorId, standIn: ActorId, more: object = {}, actor = person): Posted {
      return held.post(actor, 'config.absence.changed@1', {
        change: 'set',
        person,
        standIn,
        from: '2026-07-01',
        until: '2026-07-14',
        ...more,
      })
    },
    /** The request as one person has it now. */
    view(actor: ActorId): InstanceView | undefined {
      const instance = instanceOf(state.log, ID)
      if (instance === undefined) throw new Error('no instance')
      const rights = standInRights(awayAt(state.log, held.now), (person) =>
        grantsFor(state.log, { id: person, groups: [] })
      )
      return readInstance(actor, withStanding(instance, SLUG, definition, rights), {
        flow: SLUG,
        definition,
        log: state.log,
        grants: grantsFor(state.log, { id: actor, groups: [] }),
      })
    },
    instance: (): ProjectedInstance => {
      const instance = instanceOf(state.log, ID)
      if (instance === undefined) throw new Error('no instance')
      return instance
    },
  }
  return held
}

const mails = (event: Event) => outboxOfEvent(event).map(({ payload }) => payload)

test('#318 while the period runs, the task also goes to the stand-in, who gets the email (S21, SE-2)', () => {
  const at = world(PLAIN)
  at.away(OKAFOR, LIN)
  at.submit()
  expect(mails(at.log().at(-1) as Event)).toEqual([
    { to: OKAFOR, step: 'advisor', standIn: LIN },
    { to: LIN, step: 'advisor', standsFor: OKAFOR },
  ])
  expect(at.view(LIN)).toMatchObject({
    standsFor: OKAFOR,
    allowedOutcomes: ['approve', 'reject', 'send_back'],
  })
  // The person keeps the task, with their own right to it.
  expect(at.view(OKAFOR)?.standsFor).toBeUndefined()
  expect(at.view(OKAFOR)?.allowedOutcomes).toHaveLength(3)
})

test('#318 the event names the stand-in as the actor and the person they stood in for (S21, I14)', () => {
  const at = world(PLAIN)
  at.submit()
  at.away(OKAFOR, LIN)
  const claimed = at.claim(LIN)
  expect(claimed).toMatchObject({ actor: LIN, payload: { holder: OKAFOR, standsFor: OKAFOR } })
  const done = at.act(LIN, 'step.completed@1', { outcome: 'approve', values: {}, comment: 'Fine' })
  expect(done).toMatchObject({ actor: LIN, payload: { outcome: 'approve', standsFor: OKAFOR } })
  expect(at.instance().done).toBe(true)
  const [entry] = timeline(at.log().slice(-1))
  expect(entry).toMatchObject({ actor: LIN, standsFor: OKAFOR })
  // The starter reads both names in the message about the end.
  expect(mails(done as Event)).toEqual([
    { to: SAM, step: 'advisor', outcome: 'approve', actor: LIN, actorFor: OKAFOR, comment: 'Fine' },
  ])
})

test('#318 before the period and after it the stand-in sees nothing and cannot decide (S21, I6, I8)', () => {
  const at = world(PLAIN)
  at.submit()
  at.away(OKAFOR, LIN, { from: '2026-07-03', until: '2026-07-04' })
  const sees = () => at.view(LIN) !== undefined
  expect(sees()).toBe(false)
  expect(at.claim(LIN)).toMatchObject({ status: 403 })
  // The days are those of the installation: the third begins at midnight in New York.
  at.now = startOfDay(Date.UTC(2026, 6, 3) / DAY, ZONE) - 1
  expect(sees()).toBe(false)
  at.now += 1
  expect(sees()).toBe(true)
  at.claim(LIN)
  // The fourth is the last day, to its end.
  at.now = startOfDay(Date.UTC(2026, 6, 5) / DAY, ZONE) - 1
  expect(sees()).toBe(true)
  at.now += 1
  expect(sees()).toBe(false)
  expect(at.act(LIN, 'step.completed@1', { outcome: 'approve', values: {} })).toMatchObject({
    status: 403,
  })
  // What the stand-in claimed is the person's task, so nothing has to be moved.
  expect(at.instance().holder).toBe(OKAFOR)
  expect(at.act(OKAFOR, 'step.completed@1', { outcome: 'approve', values: {} })).toMatchObject({
    actor: OKAFOR,
  })
})

test('#318 a person who comes back early ends it: the tasks are theirs, the decisions stand (S21)', () => {
  const at = world(formOf({ targets: [{ user: OKAFOR }] }, { targets: [{ user: OKAFOR }] }))
  at.submit()
  const set = at.away(OKAFOR, LIN) as Event
  at.claim(LIN)
  at.act(LIN, 'step.completed@1', { outcome: 'approve', values: {} })
  at.now += HOUR
  const end = { change: 'ended', absence: set.operationId }
  expect(at.post(LIN, 'config.absence.changed@1', end)).toMatchObject({ status: 403 })
  at.ok(OKAFOR, 'config.absence.changed@1', end)
  expect(at.instance().currentStep).toBe('last')
  expect(at.claim(LIN)).toMatchObject({ status: 403 })
  // Who decided for somebody keeps reading the request, as anybody who decided does.
  expect(at.view(LIN)).toMatchObject({ allowedOutcomes: [], editable: [] })
  expect(at.view(LIN)?.standsFor).toBeUndefined()
  expect(at.post(OKAFOR, 'config.absence.changed@1', end)).toMatchObject({ status: 409 })
})

test('AS-8 the API and the command take today for a day of an absence, as they say', () => {
  const at = world(formOf({ targets: [{ user: OKAFOR }] }, { targets: [{ user: OKAFOR }] }))
  const set = at.away(OKAFOR, LIN, { from: 'today', until: 'today' }) as Event
  expect(set).toMatchObject({ type: 'config.absence.changed@1', payload: { from: NOON } })
  // Another distance is not a day that the API describes.
  expect(at.away(OKAFOR, LIN, { from: 'today', until: 'tomorrow' })).toMatchObject({ status: 400 })
})

test('#318 a stand-in has no stand-in of their own (S21)', () => {
  const at = world(PLAIN)
  at.away(OKAFOR, LIN)
  at.away(LIN, LEE)
  at.submit()
  expect(mails(at.log().at(-1) as Event).map(({ to }) => to)).toEqual([OKAFOR, LIN])
  expect(at.view(LEE)).toBeUndefined()
  expect(at.claim(LEE)).toMatchObject({ status: 403 })
  expect(at.view(LIN)?.standsFor).toBe(OKAFOR)
})

test('#318 nobody decides on their own request for somebody, and the owner hears that nobody can (S21, I10)', () => {
  const at = world(PLAIN, { starter: LIN })
  at.away(OKAFOR, LIN)
  at.submit()
  expect(mails(at.log().at(-1) as Event)).toEqual([
    { to: OKAFOR, step: 'advisor' },
    {
      to: DANA,
      step: 'advisor',
      person: OKAFOR,
      standIn: LIN,
      until: startOfDay(Date.UTC(2026, 6, 15) / DAY, ZONE),
    },
  ])
  expect(at.view(LIN)?.standsFor).toBeUndefined()
  expect(at.claim(LIN)).toMatchObject({ status: 403 })
  // The task keeps its person, so it is in no queue and goes on when they are back.
  expect(at.instance().queue).toBeUndefined()
})

test('#318 in a group each person counts once, and a stand-in decides once (S21, AS-7)', () => {
  const group = formOf({
    targets: [{ user: OKAFOR }, { user: LEE }, { user: ANA }],
    completion: 'all',
  })
  const all = [outcomes(LEE), outcomes(ANA), outcomes(LIN)]
  const at = world(group, { grants: all })
  at.away(OKAFOR, LIN)
  at.away(ANA, LIN)
  at.submit()
  const round = () => {
    const open = currentRound(at.instance())
    if (open === undefined) throw new Error('no round')
    return open
  }
  expect(at.act(LIN, 'step.decided@1', { outcome: 'approve' })).toMatchObject({
    actor: LIN,
    payload: { standsFor: OKAFOR },
  })
  expect(pendingOf(round())).toEqual([LEE, ANA])
  // Dr. Lin counts once here, although Ana is away too.
  expect(at.act(LIN, 'step.decided@1', { outcome: 'approve' })).toMatchObject({ status: 409 })
  // The decision is Dr. Okafor's, so there is none left to make.
  expect(at.act(OKAFOR, 'step.decided@1', { outcome: 'reject' })).toMatchObject({ status: 409 })
  expect(trackerOf(at.instance(), group, at.log())[1]?.decisions).toEqual([
    { actor: LIN, standsFor: OKAFOR, outcome: 'approve', at: NOON },
  ])
  // The stand-in takes it back, and the person decides after all.
  const decided = at.log().findLast((event) => event.type === 'step.decided@1')
  at.ok(LIN, 'event.undone@1', {
    instanceId: ID,
    eventId: decided?.seq,
    reason: 'too early',
    version: at.version(),
  })
  expect(pendingOf(round())).toEqual([OKAFOR, LEE, ANA])
  expect(at.act(OKAFOR, 'step.decided@1', { outcome: 'approve' })).toMatchObject({ actor: OKAFOR })
})

test('#318 a decider who stands in for another one decides for themselves alone (S21, AS-7)', () => {
  const group = formOf({ targets: [{ user: OKAFOR }, { user: LIN }], completion: 'all' })
  const at = world(group, { grants: [outcomes(LIN)] })
  at.away(OKAFOR, LIN)
  at.submit()
  const told = mails(at.log().at(-1) as Event)
  // One message for each, and the owner hears that the step cannot end now.
  expect(told.map(({ to }) => to)).toEqual([OKAFOR, LIN, DANA])
  const own = at.act(LIN, 'step.decided@1', { outcome: 'approve' }) as Event
  expect(own.payload.standsFor).toBeUndefined()
  expect(at.act(LIN, 'step.decided@1', { outcome: 'approve' })).toMatchObject({ status: 409 })
  expect(pendingOf(currentRound(at.instance()) as never)).toEqual([OKAFOR])
})

test('#318 a task that a team may take stays with the team, and goes to the stand-in once the person holds it (AS-4)', () => {
  const at = world(formOf({ targets: [{ team: 'office' }] }), {
    grants: [outcomes(LEE), outcomes(ANA)],
  })
  at.away(LEE, LIN)
  at.submit()
  expect(mails(at.log().at(-1) as Event).map(({ to }) => to)).toEqual([LEE, ANA])
  expect(at.view(LIN)).toBeUndefined()
  at.claim(LEE)
  expect(at.view(LIN)?.standsFor).toBe(LEE)
  expect(at.act(LIN, 'step.completed@1', { outcome: 'approve', values: {} })).toMatchObject({
    actor: LIN,
    payload: { standsFor: LEE },
  })
})

test('#318 the stand-in has the outcomes of the person and nothing else of theirs (AC-4, I8)', () => {
  const at = world(PLAIN)
  // Dr. Lin holds every outcome, and Dr. Okafor no longer one of them.
  at.ok(DANA, 'config.grant.changed@1', { ...outcomes(LIN) })
  at.ok(DANA, 'config.grant.changed@1', {
    principal: OKAFOR,
    scopes: ['step.outcome:reject'],
    resource: `flow:${SLUG}`,
    change: 'revoked',
  })
  at.away(OKAFOR, LIN)
  at.submit()
  expect(at.view(LIN)?.allowedOutcomes).toEqual(['approve', 'send_back'])
  at.claim(LIN)
  expect(at.act(LIN, 'step.completed@1', { outcome: 'reject', values: {} })).toMatchObject({
    status: 403,
  })
  // Not to give the task away, to remind somebody or to withdraw it.
  expect(at.act(LIN, 'task.released@1', {})).toMatchObject({ status: 403 })
  expect(at.act(LIN, 'task.reassigned@1', { to: LEE, reason: 'x' })).toMatchObject({ status: 403 })
  expect(at.act(LIN, 'task.reminded@1', {})).toMatchObject({ status: 403 })
  // The step shows no answer of the form, so none reaches the stand-in either.
  const values = readableEvents(at.log(), LIN, at.log(), [], (instance) =>
    withStanding(
      instance,
      SLUG,
      PLAIN,
      standInRights(awayAt(at.log(), at.now), () => [])
    )
  ).map((event) => event.payload.values)
  expect(JSON.stringify(values)).not.toContain('only for the reader')
})

test('#318 the stand-in fills in the step as the person does, and signs in their own name (FM-3, FM-8)', () => {
  const at = world(BY_NAME)
  at.away(OKAFOR, LIN)
  at.submit()
  expect(at.view(LIN)).toMatchObject({
    editable: ['verdict', 'mark'],
    values: { summary: 'three more credits' },
  })
  at.claim(LIN)
  const values = { verdict: 'yes', mark: { typed: 'Mei Lin' } }
  const done = at.act(LIN, 'step.completed@1', { outcome: 'approve', values }) as Event
  expect(done.payload).toMatchObject({
    standsFor: OKAFOR,
    signatures: { mark: { signer: LIN, name: 'Mei Lin' } },
  })
})

test('#318 a send back by the stand-in names both and opens the form for its starter alone (WF-3)', () => {
  const at = world(PLAIN)
  at.away(OKAFOR, LIN)
  at.away(SAM, LEE)
  at.submit()
  at.claim(LIN)
  const back = at.act(LIN, 'step.sent-back@1', { to: 'request', comment: 'Which term?' }) as Event
  expect(back.payload).toMatchObject({ from: 'advisor', to: 'request', standsFor: OKAFOR })
  // The request form is Sam's draft again, and nobody stands in for a draft.
  expect(at.view(LEE)).toBeUndefined()
  expect(mails(back)).toEqual([
    {
      to: SAM,
      step: 'request',
      from: 'advisor',
      actor: LIN,
      actorFor: OKAFOR,
      comment: 'Which term?',
    },
  ])
})

test('#318 who may set an absence, and which ones are refused (S21, I8, I14)', () => {
  const at = world(PLAIN)
  const status = (result: unknown) => (result as { status?: number }).status
  expect(at.away(OKAFOR, LIN, {}, LEE)).toMatchObject({ status: 403 })
  expect(at.away(OKAFOR, LIN, {}, DANA)).toMatchObject({ status: 400 })
  expect(status(at.away(OKAFOR, OKAFOR))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { from: '2026-06-30' }))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { until: '2026-06-30' }))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { until: '2026-02-30' }))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { until: '2026-09-29' }))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { flows: ['no-such-form'] }))).toBe(400)
  expect(status(at.away(OKAFOR, LIN, { flows: ['*', SLUG] }))).toBe(400)
  const reason = 'Ruth asked by phone'
  const set = at.away(OKAFOR, LIN, { reason, until: '2026-09-28' }, DANA) as Event
  expect(set).toMatchObject({ actor: DANA, payload: { person: OKAFOR, flows: ['*'], reason } })
  // Two of one person at the same time for the same form.
  expect(status(at.away(OKAFOR, LEE, { from: '2026-08-01', until: '2026-08-02' }))).toBe(409)
  expect(status(at.away(OKAFOR, LEE, { from: '2026-09-29', until: '2026-10-02' }))).toBeUndefined()
  expect(absencesOf(at.log())).toHaveLength(2)
})

test('#318 an absence changes while it runs, except for its first day (S21, I14)', () => {
  const at = world(PLAIN)
  const set = at.away(OKAFOR, LIN, { note: 'Ask me about the budget' }) as Event
  at.now += 2 * DAY
  const change = (payload: object) =>
    at.post(OKAFOR, 'config.absence.changed@1', {
      change: 'changed',
      absence: set.operationId,
      ...payload,
    })
  expect(change({ from: '2026-07-05' })).toMatchObject({ status: 409 })
  expect(change({ standIn: LEE, until: '2026-07-20', note: null })).toMatchObject({ actor: OKAFOR })
  const [absence] = absencesOf(at.log())
  expect(absence).toMatchObject({ standIn: LEE, setBy: OKAFOR })
  expect(absence?.note).toBeUndefined()
  at.submit()
  expect(at.view(LIN)).toBeUndefined()
  expect(at.view(LEE)?.standsFor).toBe(OKAFOR)
  at.now = Date.UTC(2026, 6, 22)
  expect(change({ until: '2026-07-30' })).toMatchObject({ status: 409 })
})

test('#318 a stand-in who leaves: the period stays, nobody stands in, and people hear of it (S21, ID-5)', () => {
  const at = world(PLAIN)
  at.away(OKAFOR, LIN)
  at.submit()
  const notify = standInGone(LIN, absencesOf(at.log()), [DANA], at.now)
  expect(notify.map(({ payload }) => payload.to)).toEqual([OKAFOR, DANA])
  const left = deprovision(
    LIN,
    () => [],
    [],
    { clock: () => at.now, ids: () => 'gone' },
    { notify }
  )
  if (left.operation === undefined) throw new Error(left.reason)
  at.append(left.operation)
  expect(absencesOf(at.log())[0]?.until).toBeGreaterThan(at.now)
  expect(awayAt(at.log(), at.now)).toEqual([])
  expect(at.view(LIN)).toBeUndefined()
  expect(at.view(OKAFOR)?.allowedOutcomes).toHaveLength(3)
})

test('#318 the two ends of a period each tell one person, once (S21, SE-2, SE-5)', () => {
  const at = world(PLAIN)
  at.submit()
  const set = at.away(OKAFOR, LIN) as Event
  const [absence] = absencesOf(at.log())
  if (absence === undefined) throw new Error('no absence')
  const deps = { clock: () => at.now, ids: () => 'period' }
  const open = [{ instance: at.instance(), definition: PLAIN, owner: DANA }]
  const started = periodStarted(absence, open, awayAt(at.log(), at.now), deps)
  expect(started.payload).toMatchObject({
    absence: set.operationId,
    outbox: [{ payload: { to: LIN, person: OKAFOR, tasks: [{ request: ID, step: 'advisor' }] } }],
  })
  at.claim(LIN)
  at.act(LIN, 'step.completed@1', { outcome: 'approve', values: {} })
  expect(decidedFor(at.log(), OKAFOR, absence.from, absence.until)).toHaveLength(1)
  expect(periodEnded(absence, at.log(), deps).payload).toMatchObject({
    outbox: [
      { payload: { to: OKAFOR, decided: [{ request: ID, step: 'advisor', outcome: 'approve' }] } },
    ],
  })
})

test('#318 the owner hears at the start of a period of a request on which nobody can act (S21, I10)', () => {
  const at = world(PLAIN, { starter: LIN })
  at.submit()
  at.away(OKAFOR, LIN)
  const [absence] = absencesOf(at.log())
  if (absence === undefined) throw new Error('no absence')
  const deps = { clock: () => at.now, ids: () => 'period' }
  const open = [{ instance: at.instance(), definition: PLAIN, owner: DANA }]
  const { outbox } = periodStarted(absence, open, awayAt(at.log(), at.now), deps).payload
  expect(outbox).toMatchObject([
    { payload: { to: LIN, tasks: [] } },
    { payload: { to: DANA, instance: ID, person: OKAFOR, standIn: LIN } },
  ])
})

test('#318 a dry run with a moved clock shows who stands in and whom the reminder reaches (S21, I6, I7)', () => {
  const definition = formOf({ targets: [{ user: OKAFOR }], reminderMinutes: 24 * 60 })
  const at = world(definition)
  at.away(OKAFOR, LIN, { from: '2026-07-02', until: '2026-07-05' })
  const run = (days: number) =>
    dryRun({
      definition,
      data: { summary: 'x' },
      actor: SAM,
      flow: SLUG,
      awayAt: (time) => awayAt(at.log(), time),
      resolve: resolverFor(SAM, {}, new Map(), new Map()),
      now: NOON,
      advanceMs: days * DAY,
    })
  // On the first day Dr. Okafor is there, and a day later the reminder goes to both.
  expect(run(0).away).toBeUndefined()
  expect(run(0).intents.map(({ payload }) => payload.to)).toEqual([OKAFOR])
  expect(run(1).away).toEqual([
    {
      step: 'advisor',
      person: OKAFOR,
      standIn: LIN,
      until: startOfDay(Date.UTC(2026, 6, 6) / DAY, ZONE),
      acts: true,
    },
  ])
  expect(run(1).intents.map(({ payload }) => payload.to)).toEqual([OKAFOR, OKAFOR, LIN])
})

test('#318 the note of an absence is for the two people and the administrators (I8)', () => {
  const at = world(PLAIN)
  const set = at.away(OKAFOR, LIN, { note: 'After surgery' }) as Event
  const noteFor = (person: ActorId) =>
    readableEvents([set], person, at.log(), grantsFor(at.log(), { id: person, groups: [] }))[0]
      ?.payload.note
  expect([OKAFOR, LIN, DANA].map(noteFor)).toEqual(Array(3).fill('After surgery'))
  expect([SAM, LEE].map(noteFor)).toEqual([undefined, undefined])
})
