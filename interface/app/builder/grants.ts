// Issue #224, #232, #252, #294, AC-1, AC-2, AC-4, I1, I14: the grants the
// builder adds. A person named in a step still needs the grant of its
// outcomes, and a starter needs `instance.start`. Each grant is one
// `config.grant.changed@1` operation; a retry posts the same operation id, so
// the server appends it once. The engine authorizes each one (A9).

import { appendOperation, type Grant } from '../../client/client.js'
import { type BuilderModel, type BuilderStep, principalOfTarget, splitList } from './model.js'

/** The event type of a grant change (AC-2, I14). */
const GRANT_CHANGE_TYPE = 'config.grant.changed@1'

/** One outcome of one step for one principal. */
export type OutcomeGrant = {
  readonly step: string
  readonly target: string
  readonly principal: string
  readonly outcome: string
}

export type Granter = {
  readonly slug: string
  readonly actor: string
  readonly clock: () => number
}

/** The operation id of each grant, kept for the page's lifetime (I1). */
const grantIds = new Map<string, string>()

function idOf(...parts: readonly string[]): string {
  const key = parts.join('\u0000')
  const held = grantIds.get(key) ?? crypto.randomUUID()
  grantIds.set(key, held)
  return held
}

/**
 * The grants that let the people of a step choose its outcomes. A `starter`
 * target names every configured starter, or the person who builds when the
 * flow names none (#232). A target that a submission resolves names nobody yet.
 */
export function grantsOfStep(
  step: BuilderStep,
  starters: readonly string[],
  actor: string
): readonly OutcomeGrant[] {
  return splitList(step.outcomes).flatMap((outcome) =>
    step.targets
      .filter((target) => target !== '')
      .flatMap((target) =>
        (target === 'starter'
          ? starters.length > 0
            ? starters
            : [actor]
          : [principalOfTarget(target)]
        )
          .filter((principal) => principal !== '')
          .map((principal) => ({ step: step.key, target, principal, outcome }))
      )
  )
}

/** The grants of the whole flow that nobody has made yet. */
export function missingGrants(
  model: BuilderModel,
  held: readonly Grant[],
  slug: string,
  starters: readonly string[],
  actor: string
): readonly OutcomeGrant[] {
  return model.steps
    .flatMap((step) => grantsOfStep(step, starters, actor))
    .filter(
      (grant) =>
        !held.some(
          (entry) =>
            entry.principal === grant.principal &&
            entry.scopes.includes(`step.outcome:${grant.outcome}`) &&
            [`flow:${slug}`, `flow:${slug}/step:${grant.step}`].includes(entry.resource)
        )
    )
}

export async function grantOutcome(by: Granter, grant: OutcomeGrant): Promise<void> {
  const resource = `flow:${by.slug}/step:${grant.step}`
  await appendOperation({
    id: idOf(resource, grant.principal, grant.outcome),
    type: GRANT_CHANGE_TYPE,
    at: by.clock(),
    actor: by.actor,
    payload: {
      principal: grant.principal,
      scopes: [`step.outcome:${grant.outcome}`],
      resource,
    },
  })
}

/** Let a principal start the flow (#232). */
export async function grantStart(by: Granter, principal: string): Promise<void> {
  const resource = `flow:${by.slug}`
  await appendOperation({
    id: idOf(resource, principal, 'instance.start'),
    type: GRANT_CHANGE_TYPE,
    at: by.clock(),
    actor: by.actor,
    payload: { principal, scopes: ['instance.start'], resource },
  })
}
