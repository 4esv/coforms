import { expect, test } from 'vitest'
import { STEP_COMPLETED } from '../../engine/action.js'
import { apply } from '../../engine/apply.js'
import { decide, STEP_DECIDED } from '../../engine/decide.js'
import { dryRun } from '../../engine/dryrun.js'
import { outboxOf } from '../../engine/outbox.js'
import { trackerOf } from '../../engine/tracker.js'
import { runGolden, runModes } from '../../tools/harness/runner.js'
import {
  ANA,
  depsFor,
  directory,
  INSTANCE_ID,
  instanceAfter,
  LEE,
  LIN,
  SAM,
  stateAfter,
} from '../example-flow.js'
import {
  COMMITTEE,
  COMMITTEE_STEP,
  contextOf,
  definition,
  golden,
  STEP,
  values,
} from './scenario.js'

// Issue #293, S17, AS-7, ADR 0017: the committee step needs every member. The
// acceptance criteria of STORIES.md, on the golden path and on its prefixes.

/** The committee step of the tracker after the first `count` steps. */
function committeeAfter(count: number) {
  const steps = golden.steps.slice(0, count)
  return trackerOf(instanceAfter(steps), definition, stateAfter(steps).log)[1]
}

test('#293 the S17 golden path runs in api, cli and dry mode and reaches the golden end state (S17)', async () => {
  await runGolden(golden)
  const { state } = await runModes(golden)
  const instance = instanceAfter(golden.steps)
  expect(instance.done).toBe(true)
  // Every decision is one event, and exactly one of them completes the step.
  expect(state.log.filter((event) => event.type === STEP_DECIDED)).toHaveLength(3)
  expect(state.log.filter((event) => event.type === STEP_COMPLETED)).toHaveLength(1)
}, 60_000)

test('#293 each member gets the task, and the tracker names who still has to decide (S17)', () => {
  const told = outboxOf(stateAfter(golden.steps.slice(0, STEP.linApproves)).log)
  expect(told.map((entry) => entry.payload.to)).toEqual(COMMITTEE)
  expect(committeeAfter(STEP.leeApproves)).toMatchObject({
    state: 'opened',
    completion: 'all',
    required: 3,
    pending: [LEE, ANA],
  })
  expect(committeeAfter(STEP.leeUndoes)?.pending).toEqual([ANA])
  expect(committeeAfter(STEP.anaApproves)?.pending).toEqual([LEE, ANA])
  expect(committeeAfter(STEP.leeApprovesAgain + 1)).toMatchObject({
    state: 'completed',
    pending: [],
    decisions: [{ actor: LIN }, { actor: ANA, comment: 'The advisor supports it' }, { actor: LEE }],
  })
})

test('#293 two decisions from the same view both count, and the last one completes the step (S17)', () => {
  // Ana and Lee both read the instance after Lee took his approval back.
  const steps = golden.steps.slice(0, STEP.anaApproves)
  const view = instanceAfter(steps)
  const version = view.version ?? 0
  const at = depsFor(STEP.anaApproves)
  const ana = decide(view, ANA, 'approve', undefined, version, contextOf(ANA), at)
  expect(ana.operation?.type).toBe(STEP_DECIDED)
  const later = depsFor(STEP.leeApprovesAgain)
  const lee = decide(ana.instance, LEE, 'approve', undefined, version, contextOf(LEE), later)
  expect(lee.operation?.type).toBe(STEP_COMPLETED)
  expect(lee.instance.done).toBe(true)
})

test('#293 a rejection moves the instance at once, whoever has not decided (S17)', () => {
  const steps = golden.steps.slice(0, STEP.leeApproves)
  const view = instanceAfter(steps)
  const reject = decide(
    view,
    ANA,
    'reject',
    'The transcript is missing',
    view.version ?? 0,
    contextOf(ANA),
    depsFor(STEP.leeApproves)
  )
  if (reject.operation === undefined) throw new Error(reject.reason)
  const state = apply(reject.operation, stateAfter(steps))
  expect(reject.instance).toMatchObject({ instanceId: INSTANCE_ID, done: true })
  expect(state.log[state.log.length - 1]?.payload).toMatchObject({
    outcome: 'reject',
    comment: 'The transcript is missing',
  })
})

test('#293 a dry run shows the policy and the people the live run asks (S17, I7)', () => {
  const rehearsal = dryRun({
    definition,
    data: values,
    actor: SAM,
    resolve: directory(values),
    now: 0,
  })
  expect(rehearsal.completions).toEqual([
    {
      step: COMMITTEE_STEP,
      completion: 'all',
      required: 3,
      deciders: COMMITTEE,
      unroutable: false,
    },
  ])
  const live = outboxOf(stateAfter(golden.steps.slice(0, STEP.linApproves)).log)
  expect(rehearsal.intents).toEqual(live)
})
