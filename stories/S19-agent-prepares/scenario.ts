import { claim, complete, STEP_CLAIMED, STEP_COMPLETED } from '../../engine/action.js'
import {
  AGENT_CHANGE_TYPE,
  type Agent,
  agentsOf,
  endAgent,
  makeAgent,
} from '../../engine/agents.js'
import { DEFINITION_CHANGED, type FlowDefinition, parse } from '../../engine/definition.js'
import { DEFINITION_PUBLISHED, type Flow } from '../../engine/flow.js'
import { contentHash } from '../../engine/instance.js'
import type { Operation } from '../../engine/operation.js'
import { prepareDecision, TASK_PREPARED } from '../../engine/prepare.js'
import {
  INSTANCE_STARTED,
  INSTANCE_SUBMITTED,
  startInstance,
  submitInstance,
} from '../../engine/submission.js'
import { TEAM_CHANGE_TYPE } from '../../engine/teams.js'
import type { Requirements } from '../../tools/harness/operators.js'
import { type Step, scenario } from '../../tools/harness/scenario.js'
import {
  ADVISOR_STEP,
  ANA,
  bootstrap,
  declared,
  depsFor,
  directory,
  FLOW,
  grantsOfPerson,
  INSTANCE_ID,
  instanceAfter,
  JORDAN,
  LEE,
  membership,
  OKAFOR,
  REGISTRAR_STEP,
  REGISTRAR_TEAM,
  REQUEST_STEP,
  SAM,
  SLUG,
  samValues,
  setupSteps,
  stateAfter,
  stepResource,
} from '../example-flow.js'

// S19: an agent prepares, a person decides (STORIES.md). Lee makes a key for
// the agent "Desk helper", which may read and prepare on the form. A request
// reaches the registrar; the agent prepares an approval with the answers that
// it rests on, and the task stays where it is. Lee claims it, reads what was
// prepared and approves: the event names Lee, and it records which prepared
// decision was there and that Lee did not change it (AG-4, A9). At the end Lee
// ends the agent. The path is deterministic (I6).

/** The agent of the story: its id, its name and what its key allows (AG-1). */
export const AGENT = 'agent-1'
export const AGENT_NAME = 'Desk helper'
export const DAY = 24 * 3_600_000

/** What the agent proposes, as `coforms task prepare` posts it. */
export const COMMENT = 'Within the limit of the program'
export const NOTE = 'He finished the first part with an A'

/** The example flow with a note of the advisor, which the registrar reads (FM-3). */
export const definition: FlowDefinition = parse(`{
  "schemaVersion": 2,
  "steps": [
    {
      "key": "${REQUEST_STEP}",
      "targets": [{ "starter": "starter" }],
      "fields": [
        { "key": "summary", "control": "text", "required": true },
        { "key": "overload_credits", "control": "number", "required": true },
        { "key": "advisor", "control": "user", "required": true }
      ],
      "editable": ["summary", "overload_credits", "advisor"]
    },
    {
      "key": "${ADVISOR_STEP}",
      "targets": [{ "field": "advisor" }],
      "fields": [
        { "key": "overload_credits", "control": "number" },
        { "key": "advisor_note", "control": "text" }
      ],
      "editable": ["advisor_note"],
      "outcomes": ["approve", "send_back"]
    },
    {
      "key": "${REGISTRAR_STEP}",
      "targets": [{ "team": "${REGISTRAR_TEAM}" }],
      "fields": [
        { "key": "overload_credits", "control": "number" },
        { "key": "advisor_note", "control": "text" },
        { "key": "term", "control": "text" }
      ],
      "editable": ["advisor_note", "term"],
      "outcomes": ["approve", "reject", "send_back"]
    }
  ]
}
`)

export const flow: Flow = {
  slug: SLUG,
  versions: [{ version: 1, contentHash: contentHash(definition), definition }],
}

/** Sam's request: a two-credit overload. */
export const values = samValues(2)

/** The indexes of the story's steps after the setup, for the requirements and the tests. */
export const STEP = {
  agentMade: 6,
  start: 7,
  submit: 8,
  okaforClaim: 9,
  okaforApprove: 10,
  prepared: 11,
  leeClaim: 12,
  leeApprove: 13,
  agentEnded: 14,
} as const

/** The id of the prepared decision: the operation that made it (I1). */
export const preparedId = depsFor(STEP.prepared).ids()

function accepted(result: object): Operation {
  const { operation, reason } = result as { operation?: Operation; reason?: string }
  if (operation === undefined) throw new Error(`S19: ${reason}`)
  return operation
}

/** The golden path: the setup, the agent, the request, what was prepared, the decision and the end. */
function goldenSteps(): readonly Step[] {
  const steps: Step[] = [...setupSteps(definition)]
  const resolve = directory({ ...values, advisor_note: NOTE })
  const sam = grantsOfPerson(SAM)

  // The engine makes the agent; the server keeps the key, which is on no log (AG-1).
  const made = makeAgent(
    stateAfter(steps).log,
    AGENT,
    LEE,
    { name: AGENT_NAME, may: ['read', 'prepare'], flows: [SLUG], expiresAt: 30 * DAY },
    { now: STEP.agentMade + 1, longestMs: 365 * DAY, hasFlow: () => true },
    depsFor(STEP.agentMade)
  )
  steps.push(declared(accepted(made)))

  const started = startInstance(flow, INSTANCE_ID, values, SAM, depsFor(STEP.start), resolve, sam)
  steps.push(declared(started.operation, { flow: SLUG, instanceId: INSTANCE_ID, values }))
  const submitted = submitInstance(
    instanceAfter(steps),
    SAM,
    {},
    0,
    { flow: SLUG, definition, resolve, grants: sam, owner: SAM },
    depsFor(STEP.submit)
  )
  steps.push(declared(accepted(submitted), { instanceId: INSTANCE_ID, version: 0, values: {} }))
  const okaforClaim = claim(instanceAfter(steps), OKAFOR, 1, depsFor(STEP.okaforClaim))
  steps.push(declared(accepted(okaforClaim), { instanceId: INSTANCE_ID, expectedVersion: 1 }))
  const okaforApprove = complete(
    instanceAfter(steps),
    OKAFOR,
    'approve',
    { advisor_note: NOTE },
    2,
    { flow: SLUG, definition, grants: grantsOfPerson(OKAFOR), resolve, owner: SAM },
    depsFor(STEP.okaforApprove)
  )
  steps.push(
    declared(accepted(okaforApprove), {
      instanceId: INSTANCE_ID,
      version: 2,
      outcome: 'approve',
      values: { advisor_note: NOTE },
    })
  )

  // The agent prepares with its key; the task stays open for the team (AG-4).
  const draft = {
    outcome: 'approve',
    comment: COMMENT,
    because: [{ field: 'overload_credits' }, { field: 'advisor_note' }],
  }
  const { log } = stateAfter(steps)
  const prepared = prepareDecision(
    instanceAfter(steps),
    LEE,
    draft,
    3,
    { flow: SLUG, definition, log, grants: grantsOfPerson(LEE) },
    depsFor(STEP.prepared)
  )
  steps.push({
    ...declared(accepted(prepared), {
      instanceId: INSTANCE_ID,
      version: 3,
      ...draft,
    }),
    via: AGENT,
  })

  const leeClaim = claim(instanceAfter(steps), LEE, 3, depsFor(STEP.leeClaim))
  steps.push(declared(accepted(leeClaim), { instanceId: INSTANCE_ID, expectedVersion: 3 }))
  const approved = complete(
    instanceAfter(steps),
    LEE,
    'approve',
    {},
    4,
    {
      flow: SLUG,
      definition,
      grants: grantsOfPerson(LEE),
      resolve,
      owner: SAM,
    },
    depsFor(STEP.leeApprove),
    COMMENT
  )
  const decision = accepted(approved)
  steps.push(
    declared(
      {
        ...decision,
        payload: { ...decision.payload, prepared: { id: preparedId, changed: false } },
      },
      {
        instanceId: INSTANCE_ID,
        version: 4,
        outcome: 'approve',
        comment: COMMENT,
        values: {},
        prepared: { id: preparedId },
      }
    )
  )

  const agent = agentsOf(stateAfter(steps).log).get(AGENT) as Agent
  steps.push(declared(endAgent(agent, LEE, depsFor(STEP.agentEnded))))
  return steps
}

export const golden = scenario({
  slug: 'agent-prepares',
  flowSlug: SLUG,
  bootstrap: withSendBack(),
  membership,
  steps: goldenSteps(),
})

/** Lee may also send back in this story, so that the refusal of an agent is not one of a grant. */
function withSendBack() {
  return [
    ...bootstrap,
    {
      principal: LEE,
      scopes: ['step.outcome:send_back'],
      resource: stepResource(REGISTRAR_STEP),
    },
  ]
}

/**
 * What each step requires of its actor (I8), for the Actor operator. Lee alone
 * makes and ends the agent, and its key works for nobody else (AG-1).
 */
export const requires: Requirements = (step, index) => {
  switch (step.type) {
    case DEFINITION_CHANGED:
    case DEFINITION_PUBLISHED:
      return { scope: 'flow.build', resource: FLOW }
    case TEAM_CHANGE_TYPE:
      return { scope: 'org.teams', resource: 'org' }
    case AGENT_CHANGE_TYPE:
    case TASK_PREPARED:
      return { actors: [LEE] }
    case INSTANCE_STARTED:
      return { scope: 'instance.start', resource: FLOW }
    case INSTANCE_SUBMITTED:
      return { actors: [SAM] }
    case STEP_CLAIMED:
      return { actors: index === STEP.okaforClaim ? [OKAFOR] : [LEE, ANA, JORDAN] }
    case STEP_COMPLETED: {
      const [resource, actor] =
        index === STEP.okaforApprove ? [ADVISOR_STEP, OKAFOR] : [REGISTRAR_STEP, LEE]
      return {
        scope: 'step.outcome:approve',
        resource: stepResource(resource),
        actors: [actor],
      }
    }
    default:
      throw new Error(`S19: step ${index + 1} has no requirement (${step.type})`)
  }
}
