import { claim, complete, STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import type { Grant } from '../../engine/authorize.js'
import {
  DEFINITION_CHANGED,
  type FlowDefinition,
  parse,
  serialize,
} from '../../engine/definition.js'
import { DEFINITION_PUBLISHED, type Flow } from '../../engine/flow.js'
import { contentHash } from '../../engine/instance.js'
import type { Operation } from '../../engine/operation.js'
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
  ADVISOR_STEP,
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
  membership,
  OKAFOR,
  PRIYA,
  SAM,
  SETUP_LENGTH,
  SLUG,
  samValues,
  setupSteps,
  stateAfter,
  stepResource,
} from '../example-flow.js'

// S18: a request is rejected (STORIES.md, WF-2, ADR 0018). Dr. Okafor holds
// Sam's request on the advisor step and rejects it, which ends the request
// there: the registrar never sees it. He meant another request, so he undoes
// the rejection, reads this one and rejects it with the reason that Sam gets.

/** The advisor step of a definition of the example flow, with a reject that ends the request. */
function withRejection(definition: FlowDefinition): FlowDefinition {
  const steps = definition.steps.map((step) =>
    step.key === ADVISOR_STEP
      ? {
          ...step,
          outcomes: [...(step.outcomes ?? []), 'reject'],
          transitions: { reject: { end: 'rejected', comment: 'required' as const } },
        }
      : step
  )
  return parse(serialize({ ...definition, steps }))
}

export const definition = withRejection(definitionV1)

const flow: Flow = {
  slug: SLUG,
  versions: [{ version: 1, contentHash: contentHash(definition), definition }],
}

/** The version that the Version operator publishes between two steps (DF-2). */
export const versioning = {
  ...exampleVersioning,
  definition: withRejection(definitionV2),
  started: definition,
}

/** The grants of the cast, and the scope that lets Dr. Okafor reject (AC-4). */
export const bootstrap: readonly Grant[] = [
  ...exampleGrants,
  {
    principal: OKAFOR,
    scopes: ['step.outcome:reject'],
    resource: stepResource(ADVISOR_STEP),
  },
]

export const values = samValues(5)

export const REASON = 'Five credits over is more than your plan allows'
const UNDO_REASON = 'I meant another request'

/** The indexes of the story's steps after the setup. */
export const STEP = {
  start: SETUP_LENGTH,
  submit: SETUP_LENGTH + 1,
  claims: SETUP_LENGTH + 2,
  rejects: SETUP_LENGTH + 3,
  undoes: SETUP_LENGTH + 4,
  rejectsAgain: SETUP_LENGTH + 5,
} as const

/** What the engine needs for an outcome of Dr. Okafor. */
export const okafor = {
  flow: SLUG,
  definition,
  grants: bootstrap.filter((grant) => grant.principal === OKAFOR),
  resolve: directory(values),
  owner: SAM,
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
  const reject = (comment: string): void => {
    const at = depsFor(steps.length)
    const view = instanceAfter(steps)
    const result = complete(view, OKAFOR, 'reject', {}, version(), okafor, at, comment)
    const intent = { instanceId: INSTANCE_ID, version: version(), outcome: 'reject', values: {} }
    steps.push(declared(accepted(result), { ...intent, comment }))
  }

  const started = startInstance(flow, INSTANCE_ID, values, SAM, depsFor(STEP.start), resolve, sam)
  steps.push(declared(started.operation, { flow: SLUG, instanceId: INSTANCE_ID, values }))
  const context = { flow: SLUG, definition, resolve, grants: sam, owner: SAM }
  const submitted = submitInstance(instanceAfter(steps), SAM, {}, 0, context, depsFor(STEP.submit))
  steps.push(declared(accepted(submitted), { instanceId: INSTANCE_ID, version: 0, values: {} }))

  const claimed = claim(instanceAfter(steps), OKAFOR, version(), depsFor(STEP.claims))
  const read = { instanceId: INSTANCE_ID, expectedVersion: version() }
  steps.push(declared(accepted(claimed), read))
  reject('Not enough credits left')
  const eventId = STEP.rejects + 1
  const undone = undoAction(
    instanceAfter(steps),
    OKAFOR,
    eventId,
    UNDO_REASON,
    version(),
    {
      flow: SLUG,
      definition,
      log: stateAfter(steps).log,
      grants: grantsOfPerson(OKAFOR),
      now: STEP.undoes + 1,
      undoPeriod: 24 * 3_600_000,
    },
    depsFor(STEP.undoes)
  )
  const undo = { instanceId: INSTANCE_ID, eventId, reason: UNDO_REASON, version: version() }
  steps.push({ actor: OKAFOR, type: EVENT_UNDONE, payload: accepted(undone).payload, intent: undo })
  reject(REASON)
  return steps
}

export const golden = scenario({
  slug: 'reject-request',
  flowSlug: SLUG,
  bootstrap,
  membership,
  steps: goldenSteps(),
})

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
    case STEP_CLAIMED:
      return { actors: [OKAFOR] }
    case EVENT_UNDONE:
      // Dr. Okafor made the decision, and Priya owns the flow (WF-5).
      return { actors: [OKAFOR, PRIYA] }
    case STEP_COMPLETED:
      return {
        scope: 'step.outcome:reject',
        resource: stepResource(ADVISOR_STEP),
        actors: [OKAFOR],
      }
    default:
      throw new Error(`S18: step ${index + 1} has no requirement (${step.type})`)
  }
}
