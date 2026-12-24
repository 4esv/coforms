// Who may do what with one form, as a table: a row for each person, group or
// team and a column for each ability. A cell gives or takes the scopes behind
// it, and one post is one event in the audit log (AC-2, I14). Pure.

import type { Grant } from '../../../../client/client.js'
import {
  type Directory,
  heldBy,
  outcomeOf,
  outcomeScope,
  type Principal,
  placeOf,
  principalOf,
  reaches,
  resourceOf,
} from '../../../data/access.js'

export interface Ability {
  readonly key: string
  readonly label: string
  readonly about: string
  /** The first one is what makes the ability; the rest goes with it. */
  readonly scopes: readonly [string, ...string[]]
}

export const ABILITIES: readonly Ability[] = [
  {
    key: 'submit',
    label: 'Submit',
    about: 'Submit requests',
    scopes: ['instance.start', 'flow.read'],
  },
  {
    key: 'read',
    label: 'See all',
    about: 'See every request of the form and its history',
    scopes: ['instance.read', 'instance.timeline', 'flow.read'],
  },
  {
    key: 'reassign',
    label: 'Reassign',
    about: 'Reassign work and send reminders',
    scopes: ['task.reassign', 'flow.read'],
  },
  {
    key: 'cancel',
    label: 'Cancel',
    about: 'Cancel requests',
    scopes: ['instance.cancel', 'flow.read'],
  },
  {
    key: 'text',
    label: 'Edit text',
    about: 'Change text and options, test the form and publish that',
    scopes: ['flow.edit', 'flow.dryrun', 'flow.read'],
  },
  {
    key: 'build',
    label: 'Edit all',
    about: 'Change every part of the form and publish it',
    scopes: ['flow.build', 'flow.edit', 'flow.dryrun', 'flow.read'],
  },
  {
    key: 'access',
    label: 'Give access',
    about: 'Decide who has access to the form',
    scopes: ['flow.grant', 'flow.read'],
  },
]

export interface Preset {
  readonly key: string
  readonly label: string
  readonly about: string
  readonly abilities: readonly string[]
  /** It counts at chosen steps. */
  readonly steps?: true
}

export const PRESETS: readonly Preset[] = [
  {
    key: 'requester',
    label: 'Requester',
    about: 'Submits requests and follows their own.',
    abilities: ['submit'],
  },
  {
    key: 'approver',
    label: 'Approver',
    about: 'Decides at the steps that you choose, when they are assigned.',
    abilities: [],
    steps: true,
  },
  {
    key: 'viewer',
    label: 'Viewer',
    about: 'Sees every request and its history, and changes nothing.',
    abilities: ['read'],
  },
  {
    key: 'editor',
    label: 'Editor',
    about: 'Changes text and options, and publishes them.',
    abilities: ['read', 'text'],
  },
  {
    key: 'owner',
    label: 'Owner',
    about: 'Runs the form: changes and publishes it, reassigns, cancels and gives access.',
    abilities: ['read', 'reassign', 'cancel', 'text', 'build', 'access'],
  },
]

const abilityOf = (key: string): Ability | undefined => ABILITIES.find((entry) => entry.key === key)

/** The scopes of several abilities, each once. */
export const scopesFor = (keys: readonly string[]): readonly string[] => [
  ...new Set(keys.flatMap((key) => abilityOf(key)?.scopes ?? [])),
]

export interface AccessRow {
  readonly principal: Principal
  /** How the grants of this form name them; a change names them the same way. */
  readonly stored: readonly string[]
  /** Held on this form. */
  readonly own: ReadonlySet<string>
  /** Held on every form or for the organization: it changes under Roles and access. */
  readonly wide: ReadonlySet<string>
  /** The outcomes at each step, by the key of the step. */
  readonly decides: ReadonlyMap<string, ReadonlySet<string>>
}

const EVERY_STEP = ''

/** The rows of a form: who holds something on it first, then who holds it everywhere. */
export function accessRows(
  slug: string,
  grants: readonly Grant[],
  directory: Directory
): readonly AccessRow[] {
  const rows = new Map<
    string,
    {
      principal: Principal
      stored: Set<string>
      own: Set<string>
      wide: Set<string>
      decides: Map<string, Set<string>>
    }
  >()
  for (const grant of grants) {
    const step = placeOf(grant.resource).step
    // Whoever manages the access of the organization does so for each form.
    const manages = ['org', '*'].includes(grant.resource) && grant.scopes.includes('org.grants')
    if (!manages && !reaches(grant.resource, slug, step)) continue
    const principal = principalOf(grant.principal, directory)
    const row = rows.get(principal.key) ?? {
      principal,
      stored: new Set<string>(),
      own: new Set<string>(),
      wide: new Set<string>(),
      decides: new Map<string, Set<string>>(),
    }
    rows.set(principal.key, row)
    const here = placeOf(grant.resource).slug === slug
    if (here) row.stored.add(grant.principal)
    if (manages) row.wide.add('flow.grant')
    if (grant.resource === 'org') continue
    for (const scope of grant.scopes) {
      const outcome = outcomeOf(scope)
      if (outcome !== undefined) {
        const at = step ?? EVERY_STEP
        row.decides.set(at, (row.decides.get(at) ?? new Set()).add(outcome))
      } else if (step === undefined) (here ? row.own : row.wide).add(scope)
    }
  }
  return [...rows.values()]
    .filter((row) => row.own.size + row.wide.size + row.decides.size > 0)
    .map((row) => ({ ...row, stored: [...row.stored] }))
    .sort((a, b) => Number(b.stored.length > 0) - Number(a.stored.length > 0))
}

/** Whether a row has an ability, and whether that comes from a wider place. */
export function abilityAt(row: AccessRow, ability: Ability): 'own' | 'wide' | undefined {
  const [scope] = ability.scopes
  return row.wide.has(scope) ? 'wide' : row.own.has(scope) ? 'own' : undefined
}

/** The scopes that go with an ability and that nothing else of the row needs. */
export function scopesToTake(row: AccessRow, ability: Ability): readonly string[] {
  const kept = ABILITIES.filter(
    (entry) =>
      entry.key !== ability.key && row.own.has(entry.scopes[0]) && entry.scopes[0] !== undefined
  )
  // "Edit all" holds "Edit text" within it: taking it away leaves the smaller one.
  const needed = new Set(kept.flatMap((entry) => entry.scopes))
  if (row.decides.size > 0) needed.add('flow.read')
  return ability.scopes.filter(
    (scope, index) => row.own.has(scope) && (index === 0 || !needed.has(scope))
  )
}

/** Every grant that the form itself gives a row, to take it all away and to give it back. */
export const ownGrants = (
  slug: string,
  row: AccessRow,
  grants: readonly Grant[]
): readonly Grant[] =>
  grants.filter(
    (grant) => row.stored.includes(grant.principal) && placeOf(grant.resource).slug === slug
  )

export interface StepWork {
  readonly key: string
  readonly name: string
  /** What the form calls each outcome. */
  readonly verb: (outcome: string) => string
  readonly outcomes: readonly string[]
  /** As the model of the builder writes them: `team:finance`, `user:<id>`, `manager-of:starter`. */
  readonly targets: readonly string[]
}

export interface Gap {
  readonly principal: Principal
  readonly step: string
  readonly stepName: string
  readonly outcomes: readonly string[]
}

/** Who gets the work of a step and may give none of its outcomes: a request would stop there. */
export function gapsOf(
  slug: string,
  steps: readonly StepWork[],
  grants: readonly Grant[],
  directory: Directory
): readonly Gap[] {
  return steps.flatMap((step) =>
    step.outcomes.length === 0
      ? []
      : step.targets.flatMap((target) => {
          if (!/^(user|group|team):/.test(target)) return []
          const principal = principalOf(target, directory)
          const as =
            principal.kind === 'person'
              ? new Set(heldBy(principal.id, directory).keys())
              : new Set([principal.key])
          const can = (outcome: string): boolean =>
            grants.some(
              (grant) =>
                grant.scopes.includes(outcomeScope(outcome)) &&
                reaches(grant.resource, slug, step.key) &&
                as.has(principalOf(grant.principal, directory).key)
            )
          return step.outcomes.some(can)
            ? []
            : [{ principal, step: step.key, stepName: step.name, outcomes: step.outcomes }]
        })
  )
}

/** The grant that lets a principal give outcomes at a step. */
export const decisionGrant = (
  slug: string,
  principal: string,
  step: string,
  outcomes: readonly string[]
): Grant => ({
  principal,
  resource: resourceOf(slug, step),
  scopes: outcomes.map(outcomeScope),
})
