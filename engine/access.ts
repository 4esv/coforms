// AC-1, AC-2, AC-3, AC-4, AS-1, AS-6, I6, I8, A9: what one person may do on one
// form, and where each right comes from. It asks `authorize` about one grant at
// a time, so it says what the engine will do and never a second opinion.

import { authorize, type Grant } from './authorize.js'
import type { FlowDefinition, Target } from './definition.js'
import type { ActorId } from './operation.js'
import { targetsOf } from './parts.js'
import { humanize } from './wording.js'

/** Who asks: the person with the groups and the teams that hold them. */
export type AccessPerson = {
  readonly id: ActorId
  readonly groups: readonly string[]
  readonly teams: readonly string[]
}

/** One grant that gives a right, and through whom the person holds it. */
export type AccessSource = {
  readonly via: 'person' | 'group' | 'team'
  readonly principal: string
  readonly resource: string
}

export type Ability = {
  readonly scope: string
  readonly label: string
  readonly allowed: boolean
  readonly sources: readonly AccessSource[]
}

export type StepAccess = {
  readonly key: string
  readonly label: string
  /**
   * Whether the step goes to the person: `yes` by name, group or team, `depends`
   * when the answers or the starter of a request decide it, else `no`.
   */
  readonly assigned: 'yes' | 'depends' | 'no'
  readonly targets: readonly Target[]
  readonly outcomes: readonly (Omit<Ability, 'scope'> & { readonly outcome: string })[]
}

/** The rights on a form, in the order that a person reads them (MVP.md 5.6). */
const RIGHTS = [
  ['flow.read', 'Read the form'],
  ['instance.start', 'Start a request'],
  ['instance.read', 'Read every request'],
  ['instance.timeline', 'Read the change history'],
  ['task.reassign', 'Reassign and release tasks'],
  ['instance.cancel', 'Cancel a request'],
  ['flow.dryrun', 'Test the form'],
  ['flow.edit', 'Edit the words of the form'],
  ['flow.build', 'Build and publish the form'],
] as const

/** What a person may do on one form. `grants` are the ones that apply to the person. */
export function accessOf(
  person: AccessPerson,
  slug: string,
  definition: FlowDefinition | undefined,
  grants: readonly Grant[]
): { readonly abilities: readonly Ability[]; readonly steps: readonly StepAccess[] } {
  const resource = `flow:${slug}`
  const right = (scope: string, on: string) => {
    const sources = grants
      .filter((grant) => authorize([grant], scope, on))
      .map((grant) => sourceOf(person, grant))
    return { allowed: sources.length > 0, sources }
  }
  return {
    abilities: RIGHTS.map(([scope, label]) => ({ scope, label, ...right(scope, resource) })),
    steps: (definition?.steps ?? []).map((step) => {
      const targets = targetsOf(step)
      const mine = targets.map((target) => reaches(person, target))
      return {
        key: step.key,
        label: step.label ?? humanize(step.key),
        assigned: mine.includes('yes') ? 'yes' : mine.includes('depends') ? 'depends' : 'no',
        targets,
        outcomes: (step.outcomes ?? []).map((outcome) => ({
          outcome,
          label: step.outcomeLabels?.[outcome] ?? humanize(outcome),
          ...right(`step.outcome:${outcome}`, `${resource}/step:${step.key}`),
        })),
      }
    }),
  }
}

function sourceOf(person: AccessPerson, { principal, resource }: Grant): AccessSource {
  if (principal === person.id) return { via: 'person', principal, resource }
  const name = principal.replace(/^(group|team):/, '')
  const group = principal.startsWith('group:') || person.groups.includes(principal)
  return { via: group ? 'group' : 'team', principal: name, resource }
}

/** Whether a target of a step is the person, may be, or is somebody else (AS-1). */
function reaches(person: AccessPerson, target: Target): 'yes' | 'depends' | 'no' {
  if ('user' in target) return target.user === person.id ? 'yes' : 'no'
  if ('group' in target) return person.groups.includes(target.group) ? 'yes' : 'no'
  if ('team' in target) return person.teams.includes(target.team) ? 'yes' : 'no'
  return 'depends'
}

/** The grants that name a person, and the forms among them that nobody else could take care of. */
export function ownedBy(
  person: ActorId,
  grants: readonly Grant[],
  slugs: readonly string[]
): readonly { readonly slug: string; readonly alone: boolean }[] {
  const cares = (grant: Grant, slug: string): boolean =>
    ['task.reassign', 'flow.build'].some((scope) => authorize([grant], scope, `flow:${slug}`))
  return slugs.flatMap((slug) => {
    const all = grants.filter((grant) => cares(grant, slug))
    const own = all.some(
      (grant) => grant.principal === person && grant.resource.startsWith(`flow:${slug}`)
    )
    return own ? [{ slug, alone: all.every((grant) => grant.principal === person) }] : []
  })
}
