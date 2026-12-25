import { ABSENCE_CHANGE_TYPE, endAbsence, setAbsence } from '../../engine/absence.js'
import { claim, complete, STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import { apply, emptyState, type State } from '../../engine/apply.js'
import { DEFINITION_CHANGED } from '../../engine/definition.js'
import { DEFINITION_PUBLISHED } from '../../engine/flow.js'
import { instanceOf, type ProjectedInstance } from '../../engine/instances.js'
import type { ActorId, Operation, OperationDeps } from '../../engine/operation.js'
import { withStanding } from '../../engine/standing.js'
import {
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
  startInstance,
  submitInstance,
} from '../../engine/submission.js'
import { TEAM_CHANGE_TYPE } from '../../engine/teams.js'
import type { Requirements } from '../../tools/harness/operators.js'
import { type Step, type StepClock, scenario, stepOperation } from '../../tools/harness/scenario.js'
import {
  bootstrap,
  DANA,
  declared,
  definitionV1,
  directory,
  FLOW,
  flow,
  grantsOfPerson,
  INSTANCE_ID,
  LIN,
  membership,
  OKAFOR,
  SAM,
  SETUP_LENGTH,
  SLUG,
  samValues,
  setupSteps,
} from '../example-flow.js'

// S21: somebody acts while a person is away (STORIES.md, AS-8, ADR 0038). Sam's
// request waits for Dr. Okafor, his advisor, who goes on leave and names Dr. Lin.
// Dr. Lin claims and approves it in their own name, and Dr. Okafor comes back
// early and ends the absence. The story declares its clock (I6), because a period
// is made of days: each step is one hour after the one before, on 1 July 2026.

const HOUR = 3_600_000

/** The start of the first day of the period, and the first instant after its last one. */
export const FROM = Date.UTC(2026, 6, 1)
export const UNTIL = Date.UTC(2026, 6, 15)

/** The clock of the story (I6). */
export const clock: StepClock = (index) => FROM + (index + 1) * HOUR

/** The injected sources of step `index`: the story clock and the `op-N` id. */
export const depsFor = (index: number): OperationDeps => ({
  clock: () => clock(index),
  ids: () => `op-${index + 1}`,
})

/** The state after the steps, replayed under the story clock. */
export function stateAfter(steps: readonly Step[]): State {
  return steps.reduce<State>(
    (state, step, index) => apply(stepOperation(step, index, clock), state),
    emptyState
  )
}

export function instanceAfter(steps: readonly Step[]): ProjectedInstance {
  const instance = instanceOf(stateAfter(steps).log, INSTANCE_ID)
  if (instance === undefined) throw new Error('S21: the steps hold no instance')
  return instance
}

export const values = samValues(2)

/** The indexes of the story's steps after the setup. */
export const STEP = {
  start: SETUP_LENGTH,
  submit: SETUP_LENGTH + 1,
  okaforIsAway: SETUP_LENGTH + 2,
  linClaims: SETUP_LENGTH + 3,
  linApproves: SETUP_LENGTH + 4,
  okaforIsBack: SETUP_LENGTH + 5,
} as const

/** The absence has the id of the operation that set it (I1). */
export const ABSENCE_ID = `op-${STEP.okaforIsAway + 1}`

/** What Dr. Lin may do for Dr. Okafor while the period runs (AC-4). */
export const LIN_FOR_OKAFOR = {
  standIn: LIN,
  person: OKAFOR,
  flows: ['*'],
  grants: grantsOfPerson(OKAFOR),
}

/** The request of the story, as Dr. Lin has it during the period. */
export const asLin = (steps: readonly Step[]) =>
  withStanding(instanceAfter(steps), SLUG, definitionV1, [LIN_FOR_OKAFOR])

function accepted(result: { readonly operation?: Operation; readonly reason?: string }): Operation {
  if (result.operation === undefined) throw new Error(result.reason)
  return result.operation
}

/** What the engine needs to judge a change of an absence at one step. */
export function absenceContext(steps: readonly Step[], actor: ActorId) {
  return {
    log: stateAfter(steps).log,
    grants: grantsOfPerson(actor),
    now: clock(steps.length),
    today: FROM,
    longestDays: 90,
    knows: () => true,
  }
}

function goldenSteps(): readonly Step[] {
  const steps: Step[] = [...setupSteps()]
  const resolve = directory(values)
  const sam = grantsOfPerson(SAM)
  const version = () => instanceAfter(steps).version ?? 0

  const started = startInstance(flow, INSTANCE_ID, values, SAM, depsFor(STEP.start), resolve, sam)
  steps.push(declared(started.operation, { flow: SLUG, instanceId: INSTANCE_ID, values }))
  const context = { flow: SLUG, definition: definitionV1, resolve, owner: SAM }
  const submitted = submitInstance(
    instanceAfter(steps),
    SAM,
    {},
    0,
    { ...context, grants: sam },
    depsFor(STEP.submit)
  )
  steps.push(declared(accepted(submitted), { instanceId: INSTANCE_ID, version: 0, values: {} }))

  const away = setAbsence(
    ABSENCE_ID,
    OKAFOR,
    { standIn: LIN, from: FROM, until: UNTIL, flows: ['*'] },
    'On leave',
    OKAFOR,
    absenceContext(steps, OKAFOR),
    depsFor(STEP.okaforIsAway)
  )
  if (!away.accepted) throw new Error(away.reason)
  steps.push(
    declared(away.operation, {
      change: 'set',
      person: OKAFOR,
      standIn: LIN,
      from: '2026-07-01',
      until: '2026-07-14',
      reason: 'On leave',
    })
  )

  const claimed = claim(asLin(steps), LIN, version(), depsFor(STEP.linClaims))
  steps.push(declared(accepted(claimed), { instanceId: INSTANCE_ID, expectedVersion: version() }))
  const approved = complete(
    asLin(steps),
    LIN,
    'approve',
    {},
    version(),
    {
      ...context,
      grants: grantsOfPerson(LIN),
      away: [away.absence],
    },
    depsFor(STEP.linApproves)
  )
  const completion = { instanceId: INSTANCE_ID, version: version(), outcome: 'approve', values: {} }
  steps.push(declared(accepted(approved), completion))

  const back = endAbsence(
    ABSENCE_ID,
    'Back early',
    OKAFOR,
    absenceContext(steps, OKAFOR),
    depsFor(STEP.okaforIsBack)
  )
  if (!back.accepted) throw new Error(back.reason)
  steps.push(
    declared(back.operation, { change: 'ended', absence: ABSENCE_ID, reason: 'Back early' })
  )
  return steps
}

export const golden = scenario({
  slug: 'stand-in',
  flowSlug: SLUG,
  bootstrap,
  membership,
  steps: goldenSteps(),
  clock,
})

/** What each step requires of its actor (I8), for the Actor operator. */
export const requires: Requirements = (step) => {
  switch (step.type) {
    case DEFINITION_CHANGED:
    case DEFINITION_PUBLISHED:
      return { scope: 'flow.build', resource: FLOW }
    case TEAM_CHANGE_TYPE:
      return { scope: 'org.teams', resource: 'org' }
    case INSTANCE_STARTED:
      return { scope: 'instance.start', resource: FLOW }
    case INSTANCE_SUBMITTED:
      return { actors: [SAM] }
    case ABSENCE_CHANGE_TYPE:
      // The person themselves, and Dana, who administers the organization.
      return { actors: [DANA, OKAFOR] }
    case STEP_CLAIMED:
    case STEP_COMPLETED:
      // A person who is away may still act on their own task.
      return { actors: [OKAFOR, LIN] }
    default:
      throw new Error(`S21: unexpected step ${step.type}`)
  }
}
