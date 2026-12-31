// Issue #267, ID-5, ID-4, AS-1, A1, I4, I8, I14, WF-5: the directory
// synchronization and the deprovision of the release server.
//
// ID-5: group membership synchronizes at sign-in and on a schedule, and when
// a user is deprovisioned their claimed tasks go back to the pool, recorded on
// the log. Sign-in records the person's profile and groups as
// `identity.principal.updated@1` (server/http.ts); the scheduled pass below
// visits every known account and records the same change for the ones that
// moved, deprovisions the accounts the directory disabled or deleted, and
// provisions the ones it holds again. The engine decides every change
// (engine/membership.ts): what a deprovision releases, who may make it, and
// what the log then says. This module only reads the directory and the store
// and appends what the engine decided, in one transaction per account (I2).
//
// The directory seam of the shared resolver (server/intents.ts) is built here
// too: the deprovisioned accounts come from the log, and the manager of a
// person comes from the directory's `manager` attribute (AS-1).

import type { Pool } from 'pg'
import { absencesOf, managesAbsences } from '../engine/absence.js'
import type { CompletionContext } from '../engine/action.js'
import { type Agent, agentsOf } from '../engine/agents.js'
import type { Grant } from '../engine/authorize.js'
import { publishedByHash } from '../engine/flow.js'
import { flowOwner } from '../engine/grants.js'
import { currentRound } from '../engine/group.js'
import type { Instance } from '../engine/instance.js'
import { instanceOf, type ProjectedInstance } from '../engine/instances.js'
import {
  DIRECTORY_ACTOR,
  deprovision,
  deprovisionedOf,
  USER_PROVISIONED,
} from '../engine/membership.js'
import { type ActorId, createOperation, type Log, type OperationDeps } from '../engine/operation.js'
import { standInGone } from '../engine/period.js'
import { loadSandbox } from '../engine/sandbox.js'
import { teamsOf } from '../engine/teams.js'
import type { Config } from './config.js'
import {
  appendOperation,
  appendOperations,
  basisOf,
  instancesHeldBy,
  listPrincipals,
  readLog,
  readTeamMembers,
  revokeSessionsOfPrincipal,
  StaleBasis,
  upsertPrincipal,
} from './db.js'
import { directoryUser, isDemo, listDirectoryGroups, listDirectoryUsers } from './directory.js'
import { newOperationId } from './ids.js'
import { grantsFor, type ResolverDirectory, resolverFor } from './intents.js'

/** What a deprovision released (ID-5, A1). */
export type DeprovisionOutcome = {
  readonly principal: ActorId
  readonly released: readonly { readonly instanceId: string; readonly step: string }[]
  /** True when the log already named the account deprovisioned, so nothing was appended (I1). */
  readonly alreadyDeprovisioned?: boolean
}

/** Who deprovisions through the API (I8): the acting principal and the grants that apply to it. */
export type DeprovisionActor = {
  readonly actor: ActorId
  readonly grants: readonly Grant[]
}

/** The engine's refusal of a deprovision (I8, ID-5). */
export class DeprovisionRefused extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'DeprovisionRefused'
  }
}

/** How often a deprovision decides again after an action on one of the instances landed first (I5). */
const MAX_ATTEMPTS = 25

/**
 * Deprovision one account on the log (ID-5, I4, I14, WF-5): the engine
 * releases each task the person holds through `task.released@1` with the
 * reason, takes them out of each group step they decide on (AS-7), and records
 * `user.deprovisioned@1`; the operations land in one transaction. The caller
 * has already made the directory stop holding the account (the API disables
 * it; the sync found it disabled or gone). An account the log already names
 * deprovisioned appends nothing (I1). Without an actor the directory itself
 * deprovisions.
 */
export async function deprovisionPrincipal(
  pool: Pool,
  config: Config,
  principal: ActorId,
  now: number,
  by?: DeprovisionActor
): Promise<DeprovisionOutcome> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await deprovisionOnce(pool, config, principal, now, by)
    } catch (error) {
      if (!(error instanceof StaleBasis) || attempt >= MAX_ATTEMPTS) throw error
    }
  }
}

/** One attempt of a deprovision, on one reading of the log. */
async function deprovisionOnce(
  pool: Pool,
  config: Config,
  principal: ActorId,
  now: number,
  by: DeprovisionActor | undefined
): Promise<DeprovisionOutcome> {
  if (deprovisionedOf(await readLog(pool)).has(principal)) {
    await revokeSessionsOfPrincipal(pool, principal, now)
    return { principal, released: [], alreadyDeprovisioned: true }
  }
  const { log, held, result } = await decideDeprovision(pool, config, principal, now, by)
  if (!result.accepted || result.operation === undefined) {
    throw new DeprovisionRefused(result.reason ?? 'the deprovision was refused')
  }
  await appendOperations(
    pool,
    [...result.releases, ...(result.removals ?? []), ...(result.endings ?? []), result.operation],
    basisOf(
      log,
      held.map((instance) => instance.instanceId)
    )
  )
  // A browser session outlives the directory account unless it is revoked.
  await revokeSessionsOfPrincipal(pool, principal, now)
  const released = result.operation.payload.released
  return {
    principal,
    released: Array.isArray(released)
      ? (released as readonly { readonly instanceId: string; readonly step: string }[])
      : [],
  }
}

/** The agents of a person that nobody ended, also the ones whose date passed (AG-5). */
export function openAgentsOf(log: Log, person: ActorId): readonly Agent[] {
  return [...agentsOf(log).values()].filter(
    (agent) => agent.person === person && agent.endedAt === undefined
  )
}

/** What the engine decides about a person who leaves (ID-5), with nothing written: the preview asks it too. */
export async function decideDeprovision(
  pool: Pool,
  config: Config,
  principal: ActorId,
  now: number,
  by: DeprovisionActor | undefined
) {
  // Who leaves can complete the step of a committee, and the skip conditions of
  // the next ones run in the sandbox (#296, AS-7). The worker and `coforms admin`
  // are processes of their own, which nothing else loads it in.
  await loadSandbox()
  const log = await readLog(pool)
  const held: ProjectedInstance[] = []
  for (const instanceId of await instancesHeldBy(pool, principal)) {
    const instance = instanceOf(log, instanceId)
    if (instance === undefined) continue
    const decides = currentRound(instance)?.deciders.includes(principal) === true
    if (instance.holder === principal || decides) held.push(instance)
  }
  const deps: OperationDeps = { clock: () => now, ids: () => newOperationId(now) }
  const contexts = await groupContexts(pool, config, log, held, principal)
  const contextOf = (instance: Instance) => contexts.get(instance.instanceId ?? '')
  // The people whom the leaving person was to stand in for hear it, with the administrators (AS-8).
  const left = absencesOf(log).filter((one) => one.standIn === principal && one.until > now)
  const notify =
    left.length === 0 ? [] : standInGone(principal, left, await administratorsOf(pool, log), now)
  const result = deprovision(principal, () => [], held, deps, {
    contextOf,
    agents: openAgentsOf(log, principal),
    notify,
    ...(by === undefined ? {} : { actor: by.actor, grants: by.grants }),
  })
  return { log, held, result }
}

/** The people who hold `org.grants` now, themselves or through a group or a team (AC-1). */
async function administratorsOf(pool: Pool, log: Log): Promise<readonly ActorId[]> {
  const gone = deprovisionedOf(log)
  return (await listPrincipals(pool))
    .filter((person) => !gone.has(person.id) && managesAbsences(grantsFor(log, person)))
    .map((person) => person.id)
}

/**
 * What the engine needs to take a person out of the group steps they decide on
 * (AS-7): the definition, the owner, and the resolver of the step that a met
 * policy enters next, which no longer resolves to that person. The directory
 * is read only when there is such a step.
 */
async function groupContexts(
  pool: Pool,
  config: Config,
  log: Log,
  held: readonly ProjectedInstance[],
  leaving: ActorId
): Promise<ReadonlyMap<string, CompletionContext>> {
  const contexts = new Map<string, CompletionContext>()
  const grouped = held.filter((instance) => currentRound(instance) !== undefined)
  if (grouped.length === 0) return contexts
  const teams = new Map(teamsOf(log).map((team) => [team.name, team.members]))
  for (const [team, members] of await readTeamMembers(pool)) {
    teams.set(team, [...new Set([...(teams.get(team) ?? []), ...members])])
  }
  const groups = new Map(
    (await listDirectoryGroups(config)).map((group) => [
      group.id,
      group.members.map((member) => member.id),
    ])
  )
  const directory = await directoryFor(
    config,
    log,
    grouped.map((instance) => instance.starter)
  )
  const provisioned = (person: string) =>
    person !== leaving && directory.provisioned?.(person) !== false
  for (const instance of grouped) {
    const published = publishedByHash(log, instance.definitionVersion)
    if (published === undefined) continue
    const owner = flowOwner(log, instance.flow)
    contexts.set(instance.instanceId, {
      flow: instance.flow,
      definition: published.definition,
      resolve: resolverFor(instance.starter, instance.values ?? {}, teams, groups, {
        ...directory,
        provisioned,
      }),
      ...(owner === undefined ? {} : { owner }),
    })
  }
  return contexts
}

/** What one scheduled pass changed (ID-5). */
export type SyncReport = {
  /** The accounts the pass visited. */
  readonly visited: number
  /** The accounts the pass deprovisioned: disabled or deleted in the directory. */
  readonly deprovisioned: readonly ActorId[]
  /** The accounts the pass provisioned again: held by the directory after a deprovision. */
  readonly provisioned: readonly ActorId[]
}

/**
 * Synchronize every known account with the directory (ID-5, ID-4, #267). A
 * person the directory holds and enables has their profile and groups
 * recorded when they changed, exactly as a sign-in records them, and is
 * provisioned again when the log named them deprovisioned. A person the
 * directory disabled or no longer holds is deprovisioned, with their tasks
 * back in the pool. Each account is read by its id, so a listing that is cut
 * short never makes a person look gone.
 */
export async function syncDirectory(pool: Pool, config: Config, now: number): Promise<SyncReport> {
  const groupsOf = new Map<string, string[]>()
  for (const group of await listDirectoryGroups(config)) {
    for (const member of group.members) {
      const held = groupsOf.get(member.id)
      if (held === undefined) groupsOf.set(member.id, [group.id])
      else held.push(group.id)
    }
  }
  const principals = [...(await listPrincipals(pool))]
  // Nobody signs in to a demo before a visitor acts as them, so the pass
  // records every demo person. Pages then name them and email reaches them (ID-7).
  if (isDemo(config)) {
    const known = new Set(principals.map((principal) => principal.id))
    for (const user of await listDirectoryUsers(config)) {
      if (!known.has(user.id) && user.status !== 'disabled') {
        principals.push({ id: user.id, displayName: user.displayName, groups: [] })
      }
    }
  }
  const gone = deprovisionedOf(await readLog(pool))
  const deprovisioned: ActorId[] = []
  const provisioned: ActorId[] = []
  for (const principal of principals) {
    const user = await directoryUser(config, principal.id)
    if (user === undefined || user.status === 'disabled') {
      if (gone.has(principal.id)) continue
      await deprovisionPrincipal(pool, config, principal.id, now)
      deprovisioned.push(principal.id)
      continue
    }
    if (gone.has(principal.id)) {
      await appendOperation(
        pool,
        createOperation(
          USER_PROVISIONED,
          { principal: principal.id },
          { clock: () => now, ids: () => newOperationId(now) },
          DIRECTORY_ACTOR
        )
      )
      provisioned.push(principal.id)
    }
    await upsertPrincipal(pool, {
      id: principal.id,
      displayName: user.displayName === '' ? principal.displayName : user.displayName,
      ...(user.email === ''
        ? principal.email === undefined
          ? {}
          : { email: principal.email }
        : { email: user.email }),
      groups: [...(groupsOf.get(principal.id) ?? [])].sort(),
    })
  }
  return { visited: principals.length, deprovisioned, provisioned }
}

/**
 * The directory seam of one request's resolver (ID-5, AS-1, #267): the
 * accounts the log names deprovisioned resolve to nobody, and the manager of
 * each named starter is read from the directory once, so `manager-of:starter`
 * resolves without a directory read inside the pure resolver.
 */
export async function directoryFor(
  config: Config,
  log: Log,
  starters: readonly (string | undefined)[]
): Promise<ResolverDirectory> {
  const gone = deprovisionedOf(log)
  const managers = new Map<string, string | undefined>()
  for (const starter of new Set(starters)) {
    if (starter === undefined || starter === '') continue
    try {
      managers.set(starter, (await directoryUser(config, starter))?.managerId)
    } catch {
      // A directory that cannot be read names no manager for this request:
      // the step goes to Unroutable with the reason, never to a guess (I10).
      managers.set(starter, undefined)
    }
  }
  return {
    provisioned: (principal) => !gone.has(principal),
    managerOf: (principal) => managers.get(principal),
  }
}
