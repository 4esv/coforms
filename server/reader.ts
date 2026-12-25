// I8, AS-4, ID-5, ADR 0021: one person as the reads that load many requests need
// them. The grants and the live targets come from the log and the session, so
// every such read lets the person see what the read of one request does.

import type { ActingAgent } from '../engine/agents.js'
import type { Grant } from '../engine/authorize.js'
import type { FlowDefinition, Target } from '../engine/definition.js'
import { publishedByHash } from '../engine/flow.js'
import type { Instance } from '../engine/instance.js'
import { refreshLive } from '../engine/instances.js'
import type { Event, Log } from '../engine/operation.js'
import { readerOfEvents } from '../engine/readable.js'
import type { TargetResolver } from '../engine/routing.js'
import { type StandInRight, withStanding } from '../engine/standing.js'
import { teamsOf } from '../engine/teams.js'
import type { Principal } from './db.js'
import { grantsFor } from './intents.js'

/** Who reads, with the grants that apply to them and the teams and groups that they are in now. */
export type Reader = {
  readonly id: string
  readonly grants: readonly Grant[]
  readonly resolve: TargetResolver
  /** For whom they stand in now, with what each of those people may do (AS-8). */
  readonly standing: readonly StandInRight[]
  /** The agent that reads for the person, which sees no request of another form (AG-1). */
  readonly agent?: ActingAgent
}

/**
 * The reader that a principal is. `log` holds the grant changes and the team
 * changes at least, and `standing` is what `rightsNow` answers for them.
 */
export function readerOf(
  principal: Principal,
  log: Log,
  standing: readonly StandInRight[]
): Reader {
  return {
    id: principal.id,
    grants: grantsFor(log, principal),
    resolve: readerResolver(principal, teamResolver(log)),
    standing,
    ...(principal.agent === undefined ? {} : { agent: principal.agent }),
  }
}

/** The events as one reader may read them (ADR 0021), with the live targets of now (AS-4). */
export function eventsFor(reader: Reader, log: Log): (event: Event) => Event | undefined {
  return readerOfEvents(reader.id, log, reader.grants, (instance) => {
    const definition = publishedByHash(log, instance.definitionVersion)?.definition
    return definition === undefined ? instance : asReadBy(reader, instance, definition)
  })
}

/** An instance as one reader has it now: with their live targets (AS-4), and as a stand-in (AS-8). */
export function asReadBy<T extends Instance & { readonly flow: string }>(
  reader: Reader,
  instance: T,
  definition: FlowDefinition
): T {
  const live = refreshLive(instance, reader.resolve, definition)
  return withStanding(live, instance.flow, definition, reader.standing)
}

/**
 * The live targets as a read needs them: only the reader's own membership
 * decides it, and the session holds the groups of the reader (ID-5).
 */
function readerResolver(principal: Principal, teams: TargetResolver): TargetResolver {
  return (target) =>
    'group' in target
      ? principal.groups.includes(target.group)
        ? [principal.id]
        : []
      : teams(target)
}

/** The members that a team holds now (AS-4). Any other target answers nobody. */
export function teamResolver(changes: Log): TargetResolver {
  const members = new Map(teamsOf(changes).map((team) => [team.name, team.members]))
  return (target: Target) => ('team' in target ? (members.get(target.team) ?? []) : [])
}
