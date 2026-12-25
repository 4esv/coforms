// Who may do what, in words. The server holds grants: a principal, scopes and a
// resource. Everything here only reads them back for a person; the engine
// decides (AC-1, A9). Pure, so the tests need no page.

import type {
  AccessCheck,
  AccessSource,
  DirectoryGroup,
  DirectoryUser,
  Grant,
  Role,
  Team,
} from '../../client/client.js'
import { count, humanize, outcomeVerb } from '../lib/words.js'

export type PrincipalKind = 'person' | 'group' | 'team'

/** The people, the groups of the sign-in provider and the teams, as the reads answer them. */
export interface Directory {
  readonly people: readonly Pick<DirectoryUser, 'id' | 'displayName' | 'title' | 'email'>[]
  readonly groups: readonly DirectoryGroup[]
  readonly teams: readonly Team[]
}

/** Who a grant, a target or a member names. */
export interface Principal {
  /** Kind and id together, so that a team and a person never meet. */
  readonly key: string
  readonly kind: PrincipalKind
  readonly id: string
  readonly name: string
}

/** A team is stored by the name that forms use; people read it as words. */
export const teamWords = humanize

/** Read a stored principal: a person's id, `group:<id>`, `team:<name>`, or the bare id of either. */
export function principalOf(stored: string, directory: Directory): Principal {
  const [, prefix, id = stored] = /^(user|group|team):(.*)$/.exec(stored) ?? []
  const make = (kind: PrincipalKind, name: string): Principal => ({
    key: `${kind}:${id}`,
    kind,
    id,
    name,
  })
  if (prefix === 'group' || (prefix === undefined && directory.groups.some((g) => g.id === id))) {
    return make('group', directory.groups.find((g) => g.id === id)?.name ?? 'Unknown group')
  }
  if (prefix === 'team' || (prefix === undefined && directory.teams.some((t) => t.name === id))) {
    return make('team', teamWords(id))
  }
  return make('person', directory.people.find((p) => p.id === id)?.displayName ?? 'Unknown person')
}

/** The stored form of a principal, as the grants of the product write it. */
export const storedOf = (principal: Pick<Principal, 'kind' | 'id'>): string =>
  principal.kind === 'group' ? `group:${principal.id}` : principal.id

const membersOf = (team: Team): readonly string[] =>
  team.members.map((member) => member.replace(/^(user|group):/, ''))

/** The groups that hold a person. */
export const groupsOf = (person: string, directory: Directory): readonly DirectoryGroup[] =>
  directory.groups.filter((group) => group.members.some((member) => member.id === person))

/** The teams that hold a person, by name or through a group. */
export function teamsOf(person: string, directory: Directory): readonly Team[] {
  const held = new Set([person, ...groupsOf(person, directory).map((group) => group.id)])
  return directory.teams.filter((team) => membersOf(team).some((member) => held.has(member)))
}

/** The people of a team, with the people of the groups in it, each once. */
export function peopleOfTeam(team: Team, directory: Directory): readonly string[] {
  return [
    ...new Set(
      membersOf(team).flatMap(
        (member) =>
          directory.groups.find((group) => group.id === member)?.members.map(({ id }) => id) ?? [
            member,
          ]
      )
    ),
  ]
}

/** Everything a person acts as: themselves, their groups and their teams. */
export function heldBy(person: string, directory: Directory): ReadonlyMap<string, Principal> {
  const all = [
    principalOf(`user:${person}`, directory),
    ...groupsOf(person, directory).map((group) => principalOf(`group:${group.id}`, directory)),
    ...teamsOf(person, directory).map((team) => principalOf(`team:${team.name}`, directory)),
  ]
  return new Map(all.map((principal) => [principal.key, principal]))
}

/* ---- Where a grant counts --------------------------------------------------- */

export interface Place {
  readonly level: 'organization' | 'form' | 'step'
  /** Absent for every form. */
  readonly slug?: string
  readonly step?: string
}

export function placeOf(resource: string): Place {
  const [, slug, step] = /^flow:([^/]+)(?:\/step:(.+))?$/.exec(resource) ?? []
  if (slug === undefined) return { level: 'organization' }
  return {
    level: step === undefined ? 'form' : 'step',
    ...(slug === '*' ? {} : { slug }),
    ...(step === undefined || step === '*' ? {} : { step }),
  }
}

export const resourceOf = (slug: string | undefined, step?: string): string =>
  `flow:${slug ?? '*'}${step === undefined ? '' : `/step:${step}`}`

/** A place in words: "The organization", "Every form", "Purchase requisition, Budget check". */
export function placeWords(
  resource: string,
  titleOf: (slug: string) => string,
  stepOf: (slug: string, step: string) => string = (_, step) => humanize(step)
): string {
  if (resource === '*') return 'The organization and every form'
  const place = placeOf(resource)
  if (place.level === 'organization') return 'The organization'
  const form = place.slug === undefined ? 'Every form' : titleOf(place.slug)
  return place.step === undefined ? form : `${form}, ${stepOf(place.slug ?? '', place.step)}`
}

/** Whether a grant on a resource reaches a form, or a step of it. */
export function reaches(resource: string, slug: string, step?: string): boolean {
  if (resource === '*') return true
  const place = placeOf(resource)
  if (place.level === 'organization') return false
  if (place.slug !== undefined && place.slug !== slug) return false
  return place.level === 'form' || (step !== undefined && [undefined, step].includes(place.step))
}

/* ---- What a scope lets a person do ------------------------------------------ */

export const AREAS = ['Requests', 'Forms', 'Organization'] as const
export type Area = (typeof AREAS)[number]

const SCOPES: Readonly<Record<string, readonly [Area, string]>> = {
  'instance.start': ['Requests', 'Submit requests'],
  'instance.read': ['Requests', 'See every request'],
  'instance.timeline': ['Requests', 'See how the form changed in the history of a request'],
  'task.reassign': ['Requests', 'Reassign work and send reminders'],
  'instance.cancel': ['Requests', 'Cancel requests'],
  'flow.read': ['Forms', 'See the form'],
  'flow.edit': ['Forms', 'Change text and options, and publish that'],
  'flow.build': ['Forms', 'Change every part of the form and publish it'],
  'flow.dryrun': ['Forms', 'Test the form'],
  'flow.grant': ['Forms', 'Decide who has access to the form'],
  'org.grants': ['Organization', 'Manage people, roles and access'],
  'org.teams': ['Organization', 'Create teams and change who is in them'],
  'org.connectors': ['Organization', 'Set up connections to other systems'],
  'org.impersonate': ['Organization', 'Test a form as another person'],
  'org.redact': ['Organization', 'Remove the content of a file for good'],
}

const OUTCOME = 'step.outcome:'
export const outcomeScope = (outcome: string): string => `${OUTCOME}${outcome}`
export const outcomeOf = (scope: string): string | undefined =>
  scope.startsWith(OUTCOME) ? scope.slice(OUTCOME.length) : undefined

/** What a scope lets a person do, as a sentence without its subject. */
export function scopeWords(scope: string): string {
  const outcome = outcomeOf(scope)
  if (outcome !== undefined) {
    return outcome === '*'
      ? 'Give any decision'
      : `${outcomeVerb(outcome)} a request assigned to them`
  }
  return SCOPES[scope]?.[1] ?? humanize(scope.replaceAll('.', ' '))
}
export const scopeArea = (scope: string): Area => SCOPES[scope]?.[0] ?? 'Requests'

/** Scopes under their areas, in the order of the areas; an area without one is absent. */
export function byArea(
  scopes: readonly string[]
): readonly { readonly area: Area; readonly scopes: readonly string[] }[] {
  const order = Object.keys(SCOPES)
  const rank = (scope: string): number => (order.indexOf(scope) + 1 || order.length + 1) as number
  const sorted = [...scopes].sort((a, b) => rank(a) - rank(b))
  return AREAS.map((area) => ({
    area,
    scopes: sorted.filter((scope) => scopeArea(scope) === area),
  })).filter((group) => group.scopes.length > 0)
}

/* ---- Roles ------------------------------------------------------------------- */

/** One role that somebody holds at one place. */
export interface Held {
  readonly role: Role
  readonly principal: Principal
  /** The principal as the grant stores it: a change names it the same way. */
  readonly stored: string
  readonly resource: string
  /** The scopes of the role that are held here. */
  readonly scopes: readonly string[]
  /** What the same principal holds here and no role names. */
  readonly also: readonly string[]
}

export const CUSTOM_ROLE = 'custom'

/** Every role of every holder. What is held and belongs to no role stands with the first role of the holder. */
export function heldRoles(roles: readonly Role[], directory: Directory): readonly Held[] {
  const placed = new Map<string, Set<string>>()
  for (const role of roles) {
    for (const holder of role.holders) {
      const at = `${holder.principal.id} ${holder.resource}`
      const named = placed.get(at) ?? new Set<string>()
      for (const scope of role.scopes) named.add(scope)
      placed.set(at, named)
    }
  }
  const told = new Set<string>()
  return roles.flatMap((role) =>
    role.holders.map((holder): Held => {
      const at = `${holder.principal.id} ${holder.resource}`
      const first = !told.has(at)
      told.add(at)
      const custom = role.key === CUSTOM_ROLE
      const named = placed.get(at)
      const { type, id, displayName } = holder.principal
      const known = principalOf(type === 'user' ? `user:${id}` : id, directory)
      return {
        role,
        principal: known.name.startsWith('Unknown ') ? { ...known, name: displayName } : known,
        stored: id,
        resource: holder.resource,
        scopes: custom ? holder.scopes : holder.scopes.filter((s) => role.scopes.includes(s)),
        also:
          custom || !first
            ? []
            : holder.scopes.filter((scope) => scope !== 'flow.read' && named?.has(scope) !== true),
      }
    })
  )
}

/** The grants behind the roles, each principal and place once. */
export function grantsOf(roles: readonly Role[]): readonly Grant[] {
  const grants = new Map<string, Grant>()
  for (const { holders } of roles) {
    for (const { principal, resource, scopes } of holders) {
      grants.set(`${principal.id} ${resource}`, { principal: principal.id, resource, scopes })
    }
  }
  return [...grants.values()]
}

/** What gives a person a role: the role itself, or a group or a team that holds it. */
export interface PersonRole extends Held {
  /** The other places where the same group or team gives the same role. */
  readonly more?: readonly string[]
  readonly through: Principal | undefined
}

export function rolesOfPerson(
  person: string,
  held: readonly Held[],
  directory: Directory
): readonly PersonRole[] {
  const as = heldBy(person, directory)
  return held.flatMap((entry) =>
    as.has(entry.principal.key)
      ? [{ ...entry, through: entry.principal.kind === 'person' ? undefined : entry.principal }]
      : []
  )
}

/** The roles that one group or team gives at many places, each as one row. */
export function joined(roles: readonly PersonRole[]): readonly PersonRole[] {
  const rows = new Map<string, PersonRole>()
  for (const entry of roles) {
    const key =
      entry.through === undefined || entry.role.key === CUSTOM_ROLE
        ? `${rows.size}`
        : `${entry.role.key} ${entry.through.key}`
    const row = rows.get(key)
    rows.set(
      key,
      row === undefined ? entry : { ...row, also: [], more: [...(row.more ?? []), entry.resource] }
    )
  }
  return [...rows.values()]
}

/** The role that says the most about a person, for a table: the list of roles begins with the widest. */
export const chiefRole = (roles: readonly PersonRole[]): string | undefined =>
  roles.find((entry) => entry.role.key !== CUSTOM_ROLE)?.role.name

/** The people that hold the right to manage access, each once. One must stay (I8). */
export function administrators(held: readonly Held[]): ReadonlySet<string> {
  return new Set(
    held.filter((entry) => entry.scopes.includes('org.grants')).map((entry) => entry.principal.key)
  )
}

/* ---- What a person can do on one form ----------------------------------------- */

export interface Answer {
  readonly key: string
  readonly label: string
  readonly area: Area
  readonly allowed: boolean
  /** Why: "Directly, on every form". */
  readonly reasons: readonly string[]
}

/** The steps of a form with the outcomes that somebody can choose there. */
export interface StepOutcomes {
  readonly key: string
  /** What the form calls the step. */
  readonly name: string
  readonly outcomes: readonly string[]
}

const FORM_RIGHTS: ReadonlySet<string> = new Set([
  'flow.read',
  'flow.dryrun',
  'flow.edit',
  'flow.build',
])

/** What the server says that a person can do on a form, one row for each action, with why. */
export function answersOf(check: AccessCheck, directory: Directory): readonly Answer[] {
  const reasonsOf = (sources: readonly AccessSource[]): readonly string[] => [
    ...new Set(
      sources.map(({ via, principal, resource }) => {
        const known = principalOf(`${via === 'person' ? 'user' : via}:${principal.id}`, directory)
        const name = known.name.startsWith('Unknown ') ? principal.displayName : known.name
        return `${throughWords({ ...known, name })}, ${reachWords(resource)}`
      })
    ),
  ]
  return [
    ...check.abilities.map(
      ({ scope, label, allowed, sources }): Answer => ({
        key: scope,
        label,
        area: FORM_RIGHTS.has(scope) ? 'Forms' : 'Requests',
        allowed,
        reasons: reasonsOf(sources),
      })
    ),
    ...check.steps.flatMap((step) =>
      step.outcomes.map(
        ({ outcome, label, allowed, sources }): Answer => ({
          key: `${step.key}:${outcome}`,
          label: `${label} at ${step.label}`,
          area: 'Requests',
          // A decision needs the permission and the step.
          allowed: allowed && step.assigned !== 'no',
          reasons: !allowed
            ? []
            : step.assigned === 'no'
              ? ['The step is not assigned to them']
              : [
                  ...reasonsOf(sources),
                  ...(step.assigned === 'depends'
                    ? ['when a request assigns the step to them']
                    : []),
                ],
        })
      )
    ),
  ]
}

export const throughWords = (principal: Principal): string =>
  principal.kind === 'person' ? 'Directly' : `Through the ${principal.kind} ${principal.name}`

function reachWords(resource: string): string {
  const place = placeOf(resource)
  if (place.level === 'organization') return 'for the organization'
  if (place.slug === undefined) return 'on every form'
  return place.level === 'step' ? 'on this step' : 'on this form'
}

/* ---- Where forms use a group or a team ------------------------------------------ */

/** The part of a published form that says who gets its work. */
export interface FormSteps {
  readonly slug: string
  readonly title: string
  readonly steps: readonly {
    readonly key: string
    readonly label?: string
    readonly targets?: readonly unknown[]
    readonly escalationTargets?: readonly unknown[]
    /** The parts of the step, each with people of its own (WF-6). */
    readonly parts?: readonly {
      readonly targets?: readonly unknown[]
      readonly escalationTargets?: readonly unknown[]
    }[]
  }[]
}

export interface Use {
  readonly slug: string
  readonly title: string
  readonly step: string
  readonly stepName: string
  readonly as: 'Assigned to' | 'Escalated to' | 'Decides' | 'Submits' | 'Has access'
}

const names = (target: unknown, principal: Pick<Principal, 'kind' | 'id'>): boolean =>
  typeof target === 'object' &&
  target !== null &&
  (target as Record<string, unknown>)[principal.kind === 'person' ? 'user' : principal.kind] ===
    principal.id

/** The forms and steps that give work to a person, a group or a team. */
export function usesOf(
  principal: Pick<Principal, 'kind' | 'id'>,
  forms: readonly FormSteps[]
): readonly Use[] {
  return forms.flatMap((form) =>
    form.steps.flatMap((step) => {
      const use = (as: Use['as']): Use => ({
        slug: form.slug,
        title: form.title,
        step: step.key,
        stepName: step.label ?? humanize(step.key),
        as,
      })
      const work = [step, ...(step.parts ?? [])]
      return [
        ...(work.some(({ targets = [] }) => targets.some((target) => names(target, principal)))
          ? [use('Assigned to')]
          : []),
        ...(work.some(({ escalationTargets = [] }) =>
          escalationTargets.some((target) => names(target, principal))
        )
          ? [use('Escalated to')]
          : []),
      ]
    })
  )
}

/**
 * Every form that stops working in some way when a group or a team is gone: it
 * assigns a step to them, or they hold a right on it, to submit it, to decide on
 * a step or to change it. A step that is assigned to them stands once.
 */
export function everyUseOf(
  principal: Principal,
  forms: readonly FormSteps[],
  grants: readonly Grant[]
): readonly Use[] {
  const work = usesOf(principal, forms)
  const stored = new Set([storedOf(principal), `${principal.kind}:${principal.id}`])
  const held = grants.filter((grant) => stored.has(grant.principal))
  return forms.flatMap((form) => {
    const own = work.filter((use) => use.slug === form.slug)
    const at = { slug: form.slug, title: form.title }
    const on = held.filter((grant) => reaches(grant.resource, form.slug))
    const whole = new Set(on.flatMap((grant) => grant.scopes))
    const rights: Use[] = []
    if (whole.has('instance.start')) {
      rights.push({ ...at, step: '', stepName: 'Whole form', as: 'Submits' })
    }
    for (const step of form.steps) {
      const decides = held.some(
        (grant) =>
          reaches(grant.resource, form.slug, step.key) &&
          grant.scopes.some((scope) => outcomeOf(scope) !== undefined)
      )
      if (!decides || own.some((use) => use.step === step.key && use.as === 'Assigned to')) continue
      const stepName = step.label ?? humanize(step.key)
      rights.push({ ...at, step: step.key, stepName, as: 'Decides' })
    }
    const other = [...whole].some(
      (scope) =>
        scope !== 'instance.start' && scope !== 'flow.read' && outcomeOf(scope) === undefined
    )
    if (other) rights.push({ ...at, step: '', stepName: 'Whole form', as: 'Has access' })
    return [...own, ...rights]
  })
}

/** "Purchase requisition +2": the forms of a list of uses. */
export function formsWords(uses: readonly Use[]): string {
  const titles = [...new Set(uses.map((use) => use.title))]
  return titles.length === 0
    ? ''
    : titles.length === 1
      ? (titles[0] as string)
      : count(titles.length, 'form')
}
