import { expect, test } from 'vitest'
import { complete, ENDED_NOTIFICATION } from '../../engine/action.js'
import { dryRun } from '../../engine/dryrun.js'
import { readInstance } from '../../engine/instances.js'
import { outboxOf, outboxOfEvent } from '../../engine/outbox.js'
import { timeline } from '../../engine/timeline.js'
import { runGolden, runModes } from '../../tools/harness/runner.js'
import {
  depsFor,
  directory,
  instanceAfter,
  LEE,
  OKAFOR,
  SAM,
  SLUG,
  stateAfter,
} from '../example-flow.js'
import { definition, golden, okafor, REASON, STEP, values } from './scenario.js'

// S18, WF-2, ADR 0018: an outcome ends the request. The acceptance criteria
// of STORIES.md, on the golden path and on its prefixes.

/** What Sam reads after the first `count` steps. Sam holds no scope of the advisor step. */
function samReads(count: number) {
  const steps = golden.steps.slice(0, count)
  const { log } = stateAfter(steps)
  const view = readInstance(SAM, instanceAfter(steps), { flow: SLUG, definition, log, grants: [] })
  if (view === undefined) throw new Error('Sam may read his own request')
  return view
}

test('S18 the golden path runs in api, cli and dry mode and ends as rejected (S18)', async () => {
  await runGolden(golden)
  await runModes(golden)
  expect(instanceAfter(golden.steps)).toMatchObject({ done: true, result: 'rejected' })
}, 60_000)

test('S18 a rejection ends the request on its step, and no later person gets a task (S18, WF-2)', () => {
  const steps = golden.steps.slice(0, STEP.undoes)
  const view = samReads(STEP.undoes)
  expect(view.status).toMatchObject({ state: 'done', result: 'rejected', step: 2 })
  expect(view.tracker.slice(2).map((step) => step.state)).not.toContain('unopened')
  const told = outboxOf(stateAfter(steps).log).map((entry) => entry.payload.to)
  expect(told).toEqual([OKAFOR, SAM])
  expect(told).not.toContain(LEE)
})

test('S18 a rejection that needs a comment is refused without one (S18)', () => {
  const view = instanceAfter(golden.steps.slice(0, STEP.rejects))
  const at = depsFor(STEP.rejects)
  const result = complete(view, OKAFOR, 'reject', {}, view.version ?? 0, okafor, at)
  expect(result).toMatchObject({ accepted: false, instance: view })
  expect(result.reason).toContain('reject needs a comment')
})

test('S18 Sam reads who rejected his request and why, and gets it by email (S18, VT-3, SE-2)', () => {
  expect(samReads(golden.steps.length).ended).toMatchObject({
    result: 'rejected',
    by: OKAFOR,
    comment: REASON,
  })
  const { log } = stateAfter(golden.steps)
  const last = log[log.length - 1]
  if (last === undefined) throw new Error('the log is empty')
  expect(outboxOfEvent(last)).toMatchObject([
    { operation: ENDED_NOTIFICATION, payload: { to: SAM, result: 'rejected', comment: REASON } },
  ])
})

test('S18 an undo opens the step again, and the log keeps both (S18, WF-5, I4)', () => {
  const view = samReads(STEP.rejectsAgain)
  expect(view.status).toMatchObject({ state: 'in-progress', currentStep: 'advisor' })
  expect(view.ended).toBeUndefined()
  const entries = timeline(stateAfter(golden.steps).log).filter((entry) => entry.result)
  expect(entries.map((entry) => entry.undone === true)).toEqual([true, false])
})

test('S18 a dry run shows where the rejection leads (S18, I7)', () => {
  const resolve = directory(values)
  const rehearsal = dryRun({ definition, data: values, actor: SAM, resolve, now: 0 })
  expect(rehearsal.outcomes).toContainEqual({
    step: 'advisor',
    outcome: 'reject',
    end: 'rejected',
    comment: 'required',
  })
})
