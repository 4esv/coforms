import { STEP_COMPLETED } from '../../engine/action.js'
import type { Grant } from '../../engine/authorize.js'
import { decide, STEP_DECIDED } from '../../engine/decide.js'
import {
  DEFINITION_CHANGED,
  type FlowDefinition,
  parse,
  serialize,
} from '../../engine/definition.js'
import { DEFINITION_PUBLISHED, type Flow } from '../../engine/flow.js'
import { contentHash } from '../../engine/instance.js'
import type { ActorId, Operation } from '../../engine/operation.js'
import {
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
  startInstance,
  submitInstance,
} from '../../engine/submission.js'
import { TEAM_CHANGE_TYPE } from '../../engine/teams.js'
import { EVENT_UNDONE, undoAction } from '../../engine/undo.js'
import type { Requirements } from '../../tools/harness/operators.js'
import { type Step, scenario } from '../../tools/harness/scenario.js'
import {
  ANA,
  declared,
  definitionV1,
  definitionV2,
  depsFor,
  directory,
  bootstrap as exampleGrants,
  versioning as exampleVersioning,
  FLOW,
  grantsOfPerson,
  INSTANCE_ID,
  instanceAfter,
  LEE,
  LIN,
  membership,
  PRIYA,
  SAM,
  SETUP_LENGTH,
  SLUG,
  samValues,
  setupSteps,
  stateAfter,
  stepResource,
} from '../example-flow.js'

// S17: a committee signs off (STORIES.md, AS-7, ADR 0017). Sam's request
// reaches the committee step, which needs the decision of Dr. Lin, Lee and
// Ana. Dr. Lin and Lee approve. Lee takes his approval back while the step is
// open, Ana approves, and Lee approves again, which completes the step. Each
// decision is a client intent that the server resolves (ADR 0010), and the
// path is deterministic (I6).

/** The step that needs every member of the committee. */
export const COMMITTEE_STEP = 'committee'

/** The members of the committee, in the order that the step names them. */
export const COMMITTEE: readonly ActorId[] = [LIN, LEE, ANA]

/** The request form of a definition of the example flow, then the committee step. */
function withCommittee(definition: FlowDefinition): FlowDefinition {
  const [request] = definition.steps
  if (request === undefined) throw new Error('S17: the example flow has no request form')
  const committee = {
    key: COMMITTEE_STEP,
    targets: COMMITTEE.map((user) => ({ user })),
    outcomes: ['approve', 'reject'],
    completion: 'all' as const,
  }
  return parse(serialize({ ...definition, steps: [request, committee] }))
}

/** The flow of this story: the request form of the example flow, then the committee. */
export const definition = withCommittee(definitionV1)

const flow: Flow = {
  slug: SLUG,
  versions: [{ version: 1, contentHash: contentHash(definition), definition }],
}

/** The version that the Version operator publishes between two steps (DF-2). */
export const versioning = {
  ...exampleVersioning,
  definition: withCommittee(definitionV2),
  started: definition,
}

/** The grants of the cast, and the outcomes that each member may choose on the committee step (AC-4). */
export const bootstrap: readonly Grant[] = [
  ...exampleGrants,
  ...COMMITTEE.map((principal) => ({
    principal,
    scopes: ['step.outcome:approve', 'step.outcome:reject'],
    resource: stepResource(COMMITTEE_STEP),
  })),
]

export const values = samValues(2)

/** The reason Lee gives when he takes his approval back (WF-5). */
const UNDO_REASON = 'I have not read the transcript yet'

/** The indexes of the story's steps after the setup. */
export const STEP = {
  start: SETUP_LENGTH,
  submit: SETUP_LENGTH + 1,
  linApproves: SETUP_LENGTH + 2,
  leeApproves: SETUP_LENGTH + 3,
  leeUndoes: SETUP_LENGTH + 4,
  anaApproves: SETUP_LENGTH + 5,
  leeApprovesAgain: SETUP_LENGTH + 6,
} as const

/** What the engine needs for a decision of one member. */
export function contextOf(member: ActorId) {
  const grants = bootstrap.filter((grant) => grant.principal === member)
  return { flow: SLUG, definition, grants, resolve: directory(values), owner: SAM }
}

function accepted(result: { readonly operation?: Operation; readonly reason?: string }): Operation {
  if (result.operation === undefined) throw new Error(result.reason)
  return result.operation
}

function goldenSteps(): readonly Step[] {
  const steps: Step[] = [...setupSteps(definition)]
  const resolve = directory(values)
  const sam = grantsOfPerson(SAM)
  const version = () => instanceAfter(steps).version ?? 0
  const approve = (member: ActorId, comment?: string): void => {
    const operation = accepted(
      decide(
        instanceAfter(steps),
        member,
        'approve',
        comment,
        version(),
        contextOf(member),
        depsFor(steps.length)
      )
    )
    const said = comment === undefined ? {} : { comment }
    const intent = { instanceId: INSTANCE_ID, version: version(), outcome: 'approve', ...said }
    // The decision that closes the step is recorded as its completion.
    steps.push({ ...declared(operation, intent), intentType: STEP_DECIDED })
  }

  const started = startInstance(flow, INSTANCE_ID, values, SAM, depsFor(STEP.start), resolve, sam)
  steps.push(declared(started.operation, { flow: SLUG, instanceId: INSTANCE_ID, values }))
  const context = { flow: SLUG, definition, resolve, grants: sam, owner: SAM }
  const submitted = submitInstance(instanceAfter(steps), SAM, {}, 0, context, depsFor(STEP.submit))
  const submission = { instanceId: INSTANCE_ID, version: 0, values: {} }
  steps.push(declared(accepted(submitted), submission))

  approve(LIN)
  approve(LEE)
  // Lee takes back his own approval, which is the event at his step.
  const eventId = STEP.leeApproves + 1
  const undone = undoAction(
    instanceAfter(steps),
    LEE,
    eventId,
    UNDO_REASON,
    version(),
    {
      flow: SLUG,
      definition,
      log: stateAfter(steps).log,
      grants: grantsOfPerson(LEE),
      now: STEP.leeUndoes + 1,
      undoPeriod: 24 * 3_600_000,
    },
    depsFor(STEP.leeUndoes)
  )
  const undo = { instanceId: INSTANCE_ID, eventId, reason: UNDO_REASON, version: version() }
  steps.push({ actor: LEE, type: EVENT_UNDONE, payload: accepted(undone).payload, intent: undo })
  approve(ANA, 'The advisor supports it')
  approve(LEE)
  return steps
}

export const golden = scenario({
  slug: 'committee-sign-off',
  flowSlug: SLUG,
  bootstrap,
  membership,
  steps: goldenSteps(),
})

/** Who has not decided yet at one step of the golden path. */
const WAITING: Readonly<Record<number, readonly ActorId[]>> = {
  [STEP.linApproves]: COMMITTEE,
  [STEP.leeApproves]: [LEE, ANA],
  [STEP.anaApproves]: [LEE, ANA],
  [STEP.leeApprovesAgain]: [LEE],
}

/** What each step requires of its actor (I8), for the Actor operator. */
export const requires: Requirements = (step, index) => {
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
    case EVENT_UNDONE:
      // Lee made the decision, and Priya owns the flow (WF-5).
      return { actors: [LEE, PRIYA] }
    case STEP_DECIDED:
    case STEP_COMPLETED:
      return {
        scope: 'step.outcome:approve',
        resource: stepResource(COMMITTEE_STEP),
        actors: WAITING[index] ?? [],
      }
    default:
      throw new Error(`S17: step ${index + 1} has no requirement (${step.type})`)
  }
}
