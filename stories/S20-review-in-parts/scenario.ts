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
  CHAIRS_GROUP,
  declared,
  definitionV1,
  definitionV2,
  depsFor,
  directory,
  bootstrap as exampleGrants,
  versioning as exampleVersioning,
  FLOW,
  INSTANCE_ID,
  instanceAfter,
  JORDAN,
  LEE,
  LIN,
  membership,
  OKAFOR,
  PRIYA,
  REGISTRAR_TEAM,
  SAM,
  SETUP_LENGTH,
  SLUG,
  samValues,
  setupSteps,
  stateAfter,
  stepResource,
} from '../example-flow.js'

// S20: several offices review at the same time (STORIES.md, WF-6, ADR 0037).
// Sam's request reaches the step `review`, which asks the advisor, finance and
// the registrar side by side. Lee approves for finance and takes it back, Dr.
// Okafor approves, Dr. Lin approves for finance, and Ana approves for the
// registrar, which completes the step. Lee is in two parts, so a decision names
// its part. Each decision is a client intent that the server resolves (ADR
// 0010), and the path is deterministic (I6).

/** The step that asks three parts at the same time. */
export const REVIEW_STEP = 'review'

/** Finance reads a request only when it asks for more than four credits. */
const FEW_CREDITS = { '<=': [{ var: 'overload_credits' }, 4] }

/** The request form of a definition of the example flow, then the review in parts. */
export function withReview(
  source: FlowDefinition,
  parts: readonly object[] = [
    { key: 'advisor', targets: [{ field: 'advisor' }] },
    {
      key: 'finance',
      targets: [{ group: CHAIRS_GROUP }, { user: LEE }],
      skipWhen: FEW_CREDITS,
    },
    { key: 'registrar', targets: [{ team: REGISTRAR_TEAM }] },
  ]
): FlowDefinition {
  const [request] = JSON.parse(serialize(source)).steps
  const review = { key: REVIEW_STEP, outcomes: ['approve', 'send_back'], parts }
  return parse(JSON.stringify({ schemaVersion: 2, steps: [request, review] }))
}

/** The flow of this story: the request form of the example flow, then the review. */
export const definition = withReview(definitionV1)

/** The version that the Version operator publishes between two steps (DF-2). */
export const versioning = {
  ...exampleVersioning,
  definition: withReview(definitionV2),
  started: definition,
}

/** The grants of the cast, and the outcomes on the review step (AC-4). Jordan is no approver. */
export const bootstrap: readonly Grant[] = [
  ...exampleGrants,
  ...[OKAFOR, LIN, LEE, ANA].map((principal) => ({
    principal,
    scopes: ['step.outcome:approve', 'step.outcome:send_back'],
    resource: stepResource(REVIEW_STEP),
  })),
  { principal: JORDAN, scopes: ['step.outcome:send_back'], resource: stepResource(REVIEW_STEP) },
]

/** Five credits, so finance has to read the request too. */
export const values = samValues(5)

/** The reason Lee gives when he takes his approval back (WF-5). */
const UNDO_REASON = 'I have not read the fees yet'

/** The indexes of the story's steps after the setup. */
export const STEP = {
  start: SETUP_LENGTH,
  submit: SETUP_LENGTH + 1,
  leeForFinance: SETUP_LENGTH + 2,
  leeUndoes: SETUP_LENGTH + 3,
  okaforForAdvisor: SETUP_LENGTH + 4,
  linForFinance: SETUP_LENGTH + 5,
  anaForRegistrar: SETUP_LENGTH + 6,
} as const

/** What the engine needs for a decision of one person. */
export function contextOf(member: ActorId, on: FlowDefinition = definition, data = values) {
  const grants = bootstrap.filter((grant) => grant.principal === member)
  return { flow: SLUG, definition: on, grants, resolve: directory(data), owner: PRIYA }
}

function accepted(result: { readonly operation?: Operation; readonly reason?: string }): Operation {
  if (result.operation === undefined) throw new Error(result.reason)
  return result.operation
}

/** The first steps of a run: the setup, and Sam's start and submit. */
export function submittedSteps(on: FlowDefinition = definition, data = values): readonly Step[] {
  const flow: Flow = {
    slug: SLUG,
    versions: [{ version: 1, contentHash: contentHash(on), definition: on }],
  }
  const steps: Step[] = [...setupSteps(on)]
  const resolve = directory(data)
  const sam = bootstrap.filter((grant) => [SAM, 'group:All-Students'].includes(grant.principal))
  const started = startInstance(flow, INSTANCE_ID, data, SAM, depsFor(STEP.start), resolve, sam)
  steps.push(declared(started.operation, { flow: SLUG, instanceId: INSTANCE_ID, values: data }))
  const context = { flow: SLUG, definition: on, resolve, grants: sam, owner: SAM }
  const submitted = submitInstance(instanceAfter(steps), SAM, {}, 0, context, depsFor(STEP.submit))
  const submission = { instanceId: INSTANCE_ID, version: 0, values: {} }
  steps.push(declared(accepted(submitted), submission))
  return steps
}

function goldenSteps(): readonly Step[] {
  const steps: Step[] = [...submittedSteps()]
  const version = () => instanceAfter(steps).version ?? 0
  const approve = (member: ActorId, part: string, comment?: string): void => {
    const operation = accepted(
      decide(
        instanceAfter(steps),
        member,
        'approve',
        comment,
        version(),
        contextOf(member),
        depsFor(steps.length),
        part
      )
    )
    const said = comment === undefined ? {} : { comment }
    const intent = {
      instanceId: INSTANCE_ID,
      version: version(),
      outcome: 'approve',
      part,
      ...said,
    }
    // The decision that closes the step is recorded as its completion.
    steps.push({ ...declared(operation, intent), intentType: STEP_DECIDED })
  }

  approve(LEE, 'finance')
  const eventId = STEP.leeForFinance + 1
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
      grants: contextOf(LEE).grants,
      now: STEP.leeUndoes + 1,
      undoPeriod: 24 * 3_600_000,
    },
    depsFor(STEP.leeUndoes)
  )
  const undo = { instanceId: INSTANCE_ID, eventId, reason: UNDO_REASON, version: version() }
  steps.push({ actor: LEE, type: EVENT_UNDONE, payload: accepted(undone).payload, intent: undo })
  approve(OKAFOR, 'advisor', 'She can carry it')
  approve(LIN, 'finance')
  approve(ANA, 'registrar')
  return steps
}

export const golden = scenario({
  slug: 'review-in-parts',
  flowSlug: SLUG,
  bootstrap,
  membership,
  steps: goldenSteps(),
})

/** Who may approve for the part that one step of the golden path decides on. */
const WAITING: Readonly<Record<number, readonly ActorId[]>> = {
  [STEP.leeForFinance]: [LIN, LEE],
  [STEP.okaforForAdvisor]: [OKAFOR],
  [STEP.linForFinance]: [LIN, LEE],
  [STEP.anaForRegistrar]: [LEE, ANA],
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
        resource: stepResource(REVIEW_STEP),
        actors: WAITING[index] ?? [],
      }
    default:
      throw new Error(`S20: step ${index + 1} has no requirement (${step.type})`)
  }
}
