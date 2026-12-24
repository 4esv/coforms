// VT-8, ADR 0019: one submission with a conversation, for the invariant suites.
// Sam sent it; Okafor and Lee decide on it.

import { apply, emptyState, type State } from '../engine/apply.js'
import { addComment, COMMENT_ADDED } from '../engine/comments.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf, type ProjectedInstance } from '../engine/instances.js'
import { createOperation, type OperationDeps } from '../engine/operation.js'

export { COMMENT_ADDED }
export const [SAM, OKAFOR, LEE] = ['user:sam', 'user:okafor', 'user:lee']
export const SLUG = 'field-trip'

export const definition = parse(`{
  "schemaVersion": 2,
  "steps": [
    { "key": "request", "targets": [{ "starter": "starter" }] },
    { "key": "review", "targets": [{ "user": "user:okafor" }, { "user": "user:lee" }], "outcomes": ["approve"] }
  ]
}
`)

let next = 0
const deps: OperationDeps = {
  clock: () => 1_700_000_000_000 + next,
  ids: () => {
    next += 1
    return `op-${next}`
  },
}

/** The submission of Sam, sent and waiting for a decision. */
export function waiting(): State {
  const pushed = push(createFlow(SLUG), definition, deps, OKAFOR)
  const published = publish(pushed.flow, deps, OKAFOR)
  const version = published.flow.versions[0]?.contentHash
  const own = { instanceId: 'trip' }
  return [
    pushed.operation,
    published.operation,
    createOperation(
      'instance.started@1',
      {
        ...own,
        flow: SLUG,
        definitionVersion: version,
        starter: SAM,
        currentStep: 'request',
        assignees: [],
      },
      deps,
      SAM
    ),
    createOperation(
      'instance.submitted@1',
      {
        ...own,
        currentStep: 'review',
        assignees: [OKAFOR, LEE].map((user) => ({
          step: 'review',
          target: { user },
          members: [user],
        })),
      },
      deps,
      SAM
    ),
  ].reduce((state, operation) => apply(operation, state), emptyState)
}

export function tripIn(state: State): ProjectedInstance {
  const instance = instanceOf(state.log, 'trip')
  if (instance === undefined) throw new Error('the log holds no trip')
  return instance
}

/** The state after one person wrote one comment. */
export function said(
  state: State,
  actor: string,
  text: string,
  audience: 'everyone' | 'deciders' = 'everyone'
): State {
  const result = addComment(
    tripIn(state),
    actor,
    { text, audience },
    { flow: SLUG, definition, log: state.log, grants: [], grantsOf: () => [] },
    deps
  )
  if (!result.accepted) throw new Error(result.reason)
  return apply(result.operation, state)
}
