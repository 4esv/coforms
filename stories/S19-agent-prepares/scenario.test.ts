import { expect, test } from 'vitest'
import { STEP_COMPLETED } from '../../engine/action.js'
import { agentsOf } from '../../engine/agents.js'
import { apply, type State } from '../../engine/apply.js'
import { instanceOf, readInstance } from '../../engine/instances.js'
import { deprovision } from '../../engine/membership.js'
import type { Operation } from '../../engine/operation.js'
import { TASK_PREPARED } from '../../engine/prepare.js'
import { timeline } from '../../engine/timeline.js'
import { INTENT_TYPES } from '../../server/intents.js'
import { decide, predict, prefix } from '../../tools/harness/predict.js'
import { runGolden, runModes } from '../../tools/harness/runner.js'
import { operationOf, type Step } from '../../tools/harness/scenario.js'
import {
  ANA,
  directory,
  grantsOfPerson,
  INSTANCE_ID,
  LEE,
  OKAFOR,
  PRIYA,
  REGISTRAR_STEP,
  SAM,
  SLUG,
} from '../example-flow.js'
import {
  AGENT,
  COMMENT,
  DAY,
  definition,
  golden,
  NOTE,
  preparedId,
  STEP,
  values,
} from './scenario.js'

// S19, AG-1 to AG-5, AC-1, I1, I4, I8, I14: an agent prepares, a person decides.
// The golden path runs in every mode. Each acceptance criterion is a small
// deviation from it, decided by the same resolver as the release server.

const PREPARE = golden.steps[STEP.prepared] as Step
const APPROVE = golden.steps[STEP.leeApprove] as Step

/** Decide one more step on the golden path after `count` of its steps. */
function next(count: number, step: Partial<Step>, at = 1000) {
  return decide(golden, prefix(golden, count), { ...PREPARE, ...step } as Step, 99, () => at)
}

function read(state: State, person: string) {
  const instance = instanceOf(state.log, INSTANCE_ID)
  if (instance === undefined) throw new Error('S19: no instance')
  return readInstance(
    person,
    instance,
    { flow: SLUG, definition, log: state.log, grants: grantsOfPerson(person) },
    directory({ ...values, advisor_note: NOTE })
  )
}

test('S19 the golden path runs in api, cli and dry mode', async () => {
  await runGolden(golden)
  const { state } = await runModes(golden)
  const prepared = state.log[STEP.prepared]
  expect(prepared).toMatchObject({ type: TASK_PREPARED, actor: LEE, via: AGENT })
})

test('AG-4 a prepared decision moves nothing, and only the people who can take the task read it', () => {
  const [before, after] = [prefix(golden, STEP.prepared), prefix(golden, STEP.prepared + 1)]
  const [was, is] = [before, after].map((state) => instanceOf(state.log, INSTANCE_ID))
  expect(is).toEqual(was)
  for (const person of [LEE, ANA]) {
    expect(read(after, person)?.prepared, person).toMatchObject([
      { id: preparedId, agent: { id: AGENT }, forPerson: LEE, outcome: 'approve', outdated: false },
    ])
  }
  // Sam, his advisor and the owner of the form read the request and not this.
  for (const person of [SAM, OKAFOR, PRIYA]) {
    const view = read(after, person)
    expect(view, person).toBeDefined()
    expect(view?.prepared, person).toBeUndefined()
  }
})

test('AG-4 the decision names Lee, which prepared decision was there, and whether Lee changed it', () => {
  const { state } = predict(golden)
  expect(state.log[STEP.leeApprove]).toMatchObject({
    type: STEP_COMPLETED,
    actor: LEE,
    payload: { prepared: { id: preparedId, changed: false } },
  })
  expect(state.log[STEP.leeApprove]).not.toHaveProperty('via')
  for (const change of [{ comment: 'Only this term' }, { values: { term: 'Fall' } }]) {
    const other = next(STEP.leeApprove, {
      ...APPROVE,
      via: undefined,
      intent: { ...APPROVE.intent, ...change },
    })
    expect(other).toMatchObject({
      operation: { payload: { prepared: { id: preparedId, changed: true } } },
    })
  }
})

test('AG-3 an agent sends no outcome, decision, signature, publication, grant, takeover or undo', () => {
  const refused = INTENT_TYPES.filter((type) => {
    const outcome = next(STEP.leeApprove, {
      type,
      intent: {
        instanceId: INSTANCE_ID,
        version: 4,
        expectedVersion: 4,
        outcome: 'approve',
        reason: 'x',
      },
    })
    return 'error' in outcome && /a person has to do this/.test(outcome.error)
  })
  const allowed = INTENT_TYPES.filter((type) => !refused.includes(type))
  expect([...allowed].sort()).toEqual([
    'comment.added@1',
    'draft.edited@1',
    'instance.started@1',
    'instance.submitted@1',
    TASK_PREPARED,
  ])
  // And a key that may not fill is refused with what it may do.
  const start = next(STEP.prepared, { type: 'instance.started@1', intent: { flow: SLUG } })
  expect(start).toMatchObject({
    status: 403,
    error: expect.stringContaining('may read and prepare'),
  })
})

test('AC-1 what Lee loses, the agent loses at the same moment', () => {
  const without = {
    ...golden,
    bootstrap: golden.bootstrap?.filter(({ principal }) => principal !== LEE),
  }
  const outcome = decide(without, prefix(golden, STEP.prepared), PREPARE, STEP.prepared, () => 12)
  expect(outcome).toMatchObject({ status: 403 })
})

test('AG-4 an answer that changes after the preparation makes it out of date', () => {
  const state = prefix(golden, STEP.leeClaim + 1)
  expect(read(state, LEE)?.prepared?.[0]).toMatchObject({ outdated: false })
  // Ana sends it back, so what was prepared for Lee still waits for Lee, and
  // it returns with another note of the advisor.
  const steps = [
    ...golden.steps.slice(0, STEP.leeClaim),
    step(ANA, 'step.claimed@1', { expectedVersion: 3 }),
    step(ANA, 'step.sent-back@1', { to: 'advisor', comment: 'Which part?', version: 4 }),
    step(OKAFOR, 'step.claimed@1', { expectedVersion: 5 }),
    step(OKAFOR, 'step.completed@1', {
      version: 6,
      outcome: 'approve',
      values: { advisor_note: 'He dropped the first part' },
    }),
  ]
  const grants = [
    ...(golden.bootstrap ?? []),
    { principal: ANA, scopes: ['step.outcome:send_back'], resource: `flow:${SLUG}/step:registrar` },
  ]
  const run = predict({ ...golden, steps, bootstrap: grants })
  expect(run.outcomes.filter((outcome) => 'error' in outcome)).toEqual([])
  expect(read(run.state, LEE)?.prepared).toMatchObject([
    { id: preparedId, outdated: true, changedFields: ['advisor_note'] },
  ])
})

test('AG-1 AG-5 a key that ended, whose date passed or whose person left answers 401', () => {
  const late = next(STEP.prepared, {}, 31 * DAY)
  expect(late).toMatchObject({ status: 401 })
  expect(next(STEP.agentEnded + 1, {})).toMatchObject({ status: 401 })
  // The agent of Lee works for nobody else.
  expect(next(STEP.prepared, { actor: ANA })).toMatchObject({ status: 401 })

  const state = prefix(golden, STEP.prepared)
  let count = 0
  const gone = deprovision(
    LEE,
    () => [],
    [],
    { clock: () => 500, ids: () => `gone-${++count}` },
    { agents: [...agentsOf(state.log).values()] }
  )
  expect(gone.endings).toMatchObject([{ payload: { agent: AGENT, change: 'ended', person: LEE } }])
  if (gone.operation === undefined) throw new Error('S19: Lee is still there')
  const left = [...(gone.endings ?? []), gone.operation].reduce(
    (held, operation) => apply(operation, held),
    state
  )
  expect(decide(golden, left, PREPARE, STEP.prepared, () => 600)).toMatchObject({ status: 401 })
})

test('I1 the same preparation twice is one, and a newer one takes its place', () => {
  const twice = predict({ ...golden, steps: golden.steps.slice(0, STEP.prepared + 1) }).state
  const again = decide(golden, twice, PREPARE, STEP.prepared, () => 12)
  expect(again).toEqual({ operation: operationOf(twice.log[STEP.prepared] as never) })
  const newer = predict({
    ...golden,
    steps: [
      ...golden.steps.slice(0, STEP.prepared + 1),
      { ...PREPARE, intent: { ...PREPARE.intent, outcome: 'reject' } },
    ],
  }).state
  expect(read(newer, LEE)?.prepared).toMatchObject([{ outcome: 'reject' }])
})

test('AG-2 I14 every event of the agent names the person and the agent', () => {
  const { log } = predict(golden).state
  const entry = timeline(log).find(({ type }) => type === TASK_PREPARED)
  expect(entry).toMatchObject({ actor: LEE, via: AGENT, step: REGISTRAR_STEP, comment: COMMENT })
})

function step(actor: string, type: string, intent: Record<string, unknown>): Step {
  const payload = { instanceId: INSTANCE_ID, ...intent }
  return { actor, type, payload, intent: payload } satisfies Partial<Operation> & Step
}
