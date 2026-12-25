import { expect, test } from 'vitest'
import { STEP_COMPLETED } from '../../engine/action.js'
import { apply, type State } from '../../engine/apply.js'
import { decide, STEP_DECIDED } from '../../engine/decide.js'
import { dryRun } from '../../engine/dryrun.js'
import { currentRound, partsWaitingFor } from '../../engine/group.js'
import { instanceOf } from '../../engine/instances.js'
import { outboxOf } from '../../engine/outbox.js'
import { UNROUTABLE_ALERT, UNROUTABLE_QUEUE } from '../../engine/routing.js'
import { sendBack } from '../../engine/sendBack.js'
import { trackerOf } from '../../engine/tracker.js'
import { runGolden, runModes } from '../../tools/harness/runner.js'
import type { Step } from '../../tools/harness/scenario.js'
import {
  ANA,
  definitionV1,
  depsFor,
  directory,
  INSTANCE_ID,
  instanceAfter,
  JORDAN,
  LEE,
  LIN,
  OKAFOR,
  SAM,
  samValues,
  stateAfter,
} from '../example-flow.js'
import {
  contextOf,
  definition,
  golden,
  REVIEW_STEP,
  STEP,
  submittedSteps,
  values,
  withReview,
} from './scenario.js'

// Issue #317, S20, WF-6, ADR 0037: three offices review side by side. The
// acceptance criteria of STORIES.md, on the golden path and on its prefixes.

const reviewIn = (state: State, on = definition) => {
  const instance = instanceOf(state.log, INSTANCE_ID)
  if (instance === undefined) throw new Error('no instance')
  return trackerOf(instance, on, state.log)[1]
}
/** The review step of the tracker after the first `count` steps. */
const reviewAfter = (count: number) => reviewIn(stateAfter(golden.steps.slice(0, count)))
const states = (step: ReturnType<typeof reviewIn>) =>
  Object.fromEntries((step?.parts ?? []).map((part) => [part.key, part.state]))
const waits = (step: ReturnType<typeof reviewIn>) =>
  Object.fromEntries((step?.parts ?? []).map((part) => [part.key, part.pending ?? []]))

/** Who has a task at the open step, with the parts that wait for them. */
function tasksOf(state: State): Readonly<Record<string, readonly string[]>> {
  const instance = instanceOf(state.log, INSTANCE_ID)
  const round = instance === undefined ? undefined : currentRound(instance)
  return Object.fromEntries(
    [OKAFOR, LIN, LEE, ANA, JORDAN].flatMap((person) => {
      const parts = round === undefined ? [] : partsWaitingFor(round, person)
      return parts.length === 0 ? [] : [[person, parts]]
    })
  )
}

/** One more decision after some steps, as the engine takes it. */
function decideAfter(
  steps: readonly Step[],
  person: string,
  part?: string,
  on = definition,
  data = values
) {
  const view = instanceAfter(steps)
  const deps = depsFor(steps.length)
  const version = view.version ?? 0
  return decide(
    view,
    person,
    'approve',
    undefined,
    version,
    contextOf(person, on, data),
    deps,
    part
  )
}

test('#317 the S20 golden path runs in api, cli and dry mode, and the last part completes the step one time (S20)', async () => {
  await runGolden(golden)
  const { state } = await runModes(golden)
  expect(instanceAfter(golden.steps).done).toBe(true)
  expect(state.log.filter((event) => event.type === STEP_DECIDED)).toHaveLength(3)
  expect(state.log.filter((event) => event.type === STEP_COMPLETED)).toHaveLength(1)
}, 60_000)

test('#317 two of three parts approved: the step stays open and names the third and its people (S20)', () => {
  const step = reviewAfter(STEP.anaForRegistrar)
  expect(step).toMatchObject({ state: 'opened', required: 3 })
  expect(states(step)).toEqual({ advisor: 'approved', finance: 'approved', registrar: 'waiting' })
  expect(waits(step)).toEqual({ advisor: [], finance: [], registrar: [LEE, ANA, JORDAN] })
  // Everybody of the registrar has the task, and nobody of the other parts.
  expect(tasksOf(stateAfter(golden.steps.slice(0, STEP.anaForRegistrar)))).toEqual({
    [LEE]: ['registrar'],
    [ANA]: ['registrar'],
    [JORDAN]: ['registrar'],
  })
})

test('#317 an undo opens only the part of that decision (S20)', () => {
  expect(states(reviewAfter(STEP.leeUndoes)).finance).toBe('approved')
  const step = reviewAfter(STEP.okaforForAdvisor)
  expect(states(step)).toEqual({ advisor: 'waiting', finance: 'waiting', registrar: 'waiting' })
  expect(waits(step).finance).toEqual([LIN, LEE])
})

test('#317 a part that does not apply is skipped with its reason, and the step does not wait for it (S20)', () => {
  const few = samValues(3)
  const steps = submittedSteps(definition, few)
  const step = reviewIn(stateAfter(steps))
  expect(step?.parts?.[1]).toMatchObject({
    key: 'finance',
    state: 'skipped',
    condition: { '<=': [{ var: 'overload_credits' }, 4] },
  })
  expect(step?.required).toBe(2)
  const told = outboxOf(stateAfter(steps).log).map((entry) => entry.payload.to)
  expect(told).toEqual([OKAFOR, LEE, ANA, JORDAN])
  const advisor = decideAfter(steps, OKAFOR, undefined, definition, few)
  const registrar = decide(
    advisor.instance,
    ANA,
    'approve',
    undefined,
    advisor.instance.version ?? 0,
    contextOf(ANA, definition, few),
    depsFor(STEP.leeUndoes)
  )
  expect(registrar.operation?.type).toBe(STEP_COMPLETED)
})

test('#317 a step whose parts all do not apply is skipped as a step is (S20)', () => {
  const never = { '>': [{ var: 'overload_credits' }, 0] }
  const on = withReview(definitionV1, [
    { key: 'advisor', targets: [{ field: 'advisor' }], skipWhen: never },
    { key: 'finance', targets: [{ user: LEE }], skipWhen: never },
  ])
  const steps = submittedSteps(on)
  const instance = instanceAfter(steps)
  expect(instance.done).toBe(true)
  expect(trackerOf(instance, on, stateAfter(steps).log)[1]).toMatchObject({
    key: REVIEW_STEP,
    state: 'skipped',
  })
})

test('#317 a send back of one part moves the request at once, and the others lose the task (S20)', () => {
  const steps = golden.steps.slice(0, STEP.leeUndoes)
  const view = instanceAfter(steps)
  const back = sendBack(
    view,
    JORDAN,
    'request',
    'The summary is too short',
    view.version ?? 0,
    contextOf(JORDAN),
    depsFor(STEP.leeUndoes)
  )
  if (back.operation === undefined) throw new Error(back.reason)
  expect(tasksOf(stateAfter(steps))[LEE]).toEqual(['registrar'])
  const state = apply(back.operation, stateAfter(steps))
  expect(instanceOf(state.log, INSTANCE_ID)?.currentStep).toBe('request')
  expect(tasksOf(state)).toEqual({})
})

test('#317 two parts that decide from the same view both count, and one of them completes the step (S20)', () => {
  const steps = golden.steps.slice(0, STEP.linForFinance)
  const view = instanceAfter(steps)
  const version = view.version ?? 0
  const first = depsFor(STEP.linForFinance)
  const lin = decide(view, LIN, 'approve', undefined, version, contextOf(LIN), first)
  expect(lin.operation?.type).toBe(STEP_DECIDED)
  const later = depsFor(STEP.anaForRegistrar)
  const ana = decide(lin.instance, ANA, 'approve', undefined, version, contextOf(ANA), later)
  expect(ana.operation?.type).toBe(STEP_COMPLETED)
  expect(ana.instance.done).toBe(true)
})

test('#317 a person in two parts decides for each of them, and says which (S20)', () => {
  const steps = submittedSteps()
  expect(decideAfter(steps, LEE).reason).toContain('name the part')
  const finance = decideAfter(steps, LEE, 'finance')
  expect(finance.accepted).toBe(true)
  const again = (part?: string) =>
    decide(
      finance.instance,
      LEE,
      'approve',
      undefined,
      finance.instance.version ?? 0,
      contextOf(LEE),
      depsFor(STEP.leeUndoes),
      part
    )
  expect(again('finance').reason).toContain('has already decided')
  expect(again('registrar').operation?.payload).toMatchObject({ part: 'registrar' })
})

test('#317 a part that nobody resolves for reaches the owner, and the others still decide (S20, I10)', () => {
  const on = withReview(definitionV1, [
    { key: 'advisor', targets: [{ field: 'advisor' }] },
    { key: 'finance', targets: [{ team: 'nobody-yet' }] },
  ])
  const steps = submittedSteps(on)
  expect(instanceAfter(steps).queue).toBe(UNROUTABLE_QUEUE)
  const alerts = outboxOf(stateAfter(steps).log).filter(
    ({ operation }) => operation === UNROUTABLE_ALERT
  )
  expect(alerts.map(({ payload }) => payload.parts)).toEqual([['finance']])
  const advisor = decideAfter(steps, OKAFOR, undefined, on)
  expect(advisor.operation?.type).toBe(STEP_DECIDED)
  expect(advisor.instance.queue).toBe(UNROUTABLE_QUEUE)
})

test('#317 a dry run shows each part, who decides, and which ones do not apply (S20, I7)', () => {
  const rehearse = (credits: number) => {
    const data = samValues(credits)
    const resolve = directory(data)
    return dryRun({ definition, data, actor: SAM, resolve, now: 0 })
  }
  const full = rehearse(5)
  expect(full.completions?.[0]?.parts?.map(({ key, deciders }) => [key, deciders])).toEqual([
    ['advisor', [OKAFOR]],
    ['finance', [LIN, LEE]],
    ['registrar', [LEE, ANA, JORDAN]],
  ])
  const live = outboxOf(stateAfter(submittedSteps()).log)
  expect(full.intents).toEqual(live)
  const few = rehearse(3).completions?.[0]?.parts?.[1]
  expect(few).toMatchObject({
    key: 'finance',
    deciders: [],
    condition: { '<=': expect.anything() },
  })
})
