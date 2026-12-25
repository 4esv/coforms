import { expect, test } from 'vitest'
import { awayAt, setAbsence } from '../../engine/absence.js'
import { complete, STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import { dryRun } from '../../engine/dryrun.js'
import { readInstance } from '../../engine/instances.js'
import { outboxOf } from '../../engine/outbox.js'
import { withStanding } from '../../engine/standing.js'
import { timeline } from '../../engine/timeline.js'
import { runGolden, runModes } from '../../tools/harness/runner.js'
import {
  definitionV1,
  directory,
  grantsOfPerson,
  INSTANCE_ID,
  LIN,
  OKAFOR,
  PRIYA,
  SAM,
  SLUG,
} from '../example-flow.js'
import {
  ABSENCE_ID,
  absenceContext,
  asLin,
  clock,
  depsFor,
  FROM,
  golden,
  instanceAfter,
  LIN_FOR_OKAFOR,
  STEP,
  stateAfter,
  UNTIL,
  values,
} from './scenario.js'

// Issue #318, S21, AS-8, ADR 0038: Dr. Lin acts while Dr. Okafor is away. The
// acceptance criteria of STORIES.md on the golden path and on its prefixes; the
// variants with groups, teams and accounts are in tools/stand-in.test.ts.

const before = (index: number) => golden.steps.slice(0, index)

test('#318 the S21 golden path runs in api, cli and dry mode and reaches the golden end state (S21)', async () => {
  await runGolden(golden)
  const { state } = await runModes(golden)
  const decision = state.log.find((event) => event.type === STEP_COMPLETED)
  expect(decision).toMatchObject({ actor: LIN, payload: { standsFor: OKAFOR, outcome: 'approve' } })
  expect(instanceAfter(golden.steps).currentStep).toBe('registrar')
}, 60_000)

test('#318 the claim of Dr. Lin gives the task to Dr. Okafor, so nothing moves at the end (S21, AS-2)', () => {
  const claimed = stateAfter(before(STEP.linApproves)).log.at(-1)
  expect(claimed).toMatchObject({
    type: STEP_CLAIMED,
    actor: LIN,
    payload: { holder: OKAFOR, standsFor: OKAFOR },
  })
  expect(instanceAfter(before(STEP.linApproves)).holder).toBe(OKAFOR)
})

test('#318 the history names both people (S21, VT-5)', () => {
  const entries = timeline(stateAfter(golden.steps).log)
  expect(entries.find((entry) => entry.type === STEP_COMPLETED)).toMatchObject({
    actor: LIN,
    standsFor: OKAFOR,
  })
})

test('#318 outside the period Dr. Lin neither reads the request nor decides on it (S21, I6, I8)', () => {
  const read = (steps: typeof golden.steps, now: number) => {
    const { log } = stateAfter(steps)
    const rights = awayAt(log, now).map(() => LIN_FOR_OKAFOR)
    const instance = withStanding(instanceAfter(steps), SLUG, definitionV1, rights)
    const context = { flow: SLUG, definition: definitionV1, log, grants: grantsOfPerson(LIN) }
    return readInstance(LIN, instance, context)
  }
  const open = before(STEP.linClaims)
  const during = read(open, clock(STEP.linClaims))
  expect(during).toMatchObject({ standsFor: OKAFOR })
  expect(during?.allowedOutcomes).toEqual(['approve', 'send_back'])
  expect(read(before(STEP.okaforIsAway), clock(STEP.okaforIsAway))).toBeUndefined()
  expect(read(open, UNTIL)).toBeUndefined()
  // The write asks the same clock, so a page that is still open changes nothing.
  const late = complete(
    instanceAfter(before(STEP.linApproves)),
    LIN,
    'approve',
    {},
    2,
    {
      flow: SLUG,
      definition: definitionV1,
      grants: grantsOfPerson(LIN),
      resolve: directory(values),
      owner: SAM,
    },
    depsFor(STEP.linApproves)
  )
  expect(late.accepted).toBe(false)
})

test('#318 only the person and an administrator set the absence (S21, I8)', () => {
  const steps = before(STEP.okaforIsAway)
  const draft = { standIn: LIN, from: FROM, until: UNTIL, flows: ['*'] }
  const by = (actor: string) =>
    setAbsence(
      ABSENCE_ID,
      OKAFOR,
      draft,
      'On leave',
      actor,
      absenceContext(steps, actor),
      depsFor(STEP.okaforIsAway)
    )
  expect(by(PRIYA)).toMatchObject({ accepted: false, status: 403 })
  expect(by(LIN)).toMatchObject({ accepted: false, status: 403 })
})

test('#318 a dry run says who stands in and sends the email to both (S21, I7)', () => {
  const { log } = stateAfter(before(STEP.linClaims))
  const rehearsal = dryRun({
    definition: definitionV1,
    data: values,
    actor: SAM,
    resolve: directory(values),
    now: clock(STEP.linClaims),
    flow: SLUG,
    awayAt: (at) => awayAt(log, at),
  })
  expect(rehearsal.away).toEqual([
    { step: 'advisor', person: OKAFOR, standIn: LIN, until: UNTIL, acts: true },
  ])
  expect(rehearsal.intents.map(({ payload }) => [payload.to, payload.standsFor])).toEqual([
    [OKAFOR, undefined],
    [LIN, OKAFOR],
  ])
  // Sam submitted before the period, so his request told Dr. Okafor alone.
  const told = outboxOf(stateAfter(before(STEP.okaforIsAway)).log)
  expect(told.map((entry) => entry.payload.to)).toEqual([OKAFOR])
  expect(asLin(before(STEP.linClaims)).instanceId).toBe(INSTANCE_ID)
})
