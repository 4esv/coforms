// AC-1, AC-4, AS-1: which outcomes the people of a draft cannot choose yet. A
// person who is assigned still needs the permission for the outcome, and a step
// that goes to a manager or to the person in a field names nobody before a
// request arrives, so its permission goes to the people it can turn out to be.
// Pure: the engine decides every time somebody acts (A9).

import { missingGrants, type OutcomeGrant } from '../../../../app/builder/grants.js'
import { type BuilderModel, splitList } from '../../../../app/builder/model.js'
import type { Grant } from '../../../../client/client.js'
import { targetsOf } from './facts.js'

const isDynamic = (target: string): boolean => /^(field:|manager-of:)/.test(target)

/** Grants name a team with or without its prefix; the builder reads one spelling. */
export function withTeams(grants: readonly Grant[], teams: readonly string[]): readonly Grant[] {
  const named = new Set(teams.map((team) => team.replace(/^team:/, '')))
  return grants.map((grant) =>
    named.has(grant.principal) ? { ...grant, principal: `team:${grant.principal}` } : grant
  )
}

/** Who holds an outcome of a step, on the step or on the whole form. */
function holders(grants: readonly Grant[], slug: string, step: string): readonly string[] {
  return [
    ...new Set(
      grants
        .filter(
          (grant) =>
            [`flow:${slug}`, `flow:${slug}/step:${step}`].includes(grant.resource) &&
            grant.scopes.some((scope) => scope.startsWith('step.outcome:'))
        )
        .map((grant) => grant.principal)
    ),
  ]
}

export function missingAccess(
  model: BuilderModel,
  grants: readonly Grant[],
  slug: string,
  starters: readonly string[],
  me: string
): readonly OutcomeGrant[] {
  // The first step is submitted by whoever may start the form.
  const named = missingGrants(model, grants, slug, starters, me).filter(
    (entry) => entry.target !== 'starter'
  )
  const dynamic = model.steps.slice(1).flatMap((step) =>
    targetsOf(step)
      .filter(isDynamic)
      .flatMap((target) => {
        // The people whom another step with the same assignee already trusts,
        // else everybody who can submit: the assignment still names the one person.
        const like = model.steps.filter(
          (other) => other.key !== step.key && targetsOf(other).includes(target)
        )
        const trusted = like.flatMap((other) => holders(grants, slug, other.key))
        const principals = trusted.length > 0 ? [...new Set(trusted)] : starters
        return splitList(step.outcomes)
          .filter(
            (outcome) =>
              !grants.some(
                (grant) =>
                  [`flow:${slug}`, `flow:${slug}/step:${step.key}`].includes(grant.resource) &&
                  grant.scopes.includes(`step.outcome:${outcome}`)
              )
          )
          .flatMap((outcome) =>
            principals.map((principal) => ({
              step: step.key,
              target: /^(user|group|team):/.test(principal) ? principal : `user:${principal}`,
              principal,
              outcome,
            }))
          )
      })
  )
  const seen = new Set<string>()
  return [...named, ...dynamic].filter((grant) => {
    const key = `${grant.step} ${grant.principal} ${grant.outcome}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
