// VT-8, A4, I8, ADR 0019: the reads of the conversation on a submission. The
// engine decides who reads what (engine/comments.ts); this module gives it the
// log, the profiles and the mark of how far a person has read.

import type { Pool } from 'pg'
import type { Grant } from '../engine/authorize.js'
import {
  COMMENT_ADDED,
  COMMENT_CORRECTED,
  CORRECTION_MS,
  commentsOf,
  decides,
  readableOf,
  unseenComments,
  visibleComments,
} from '../engine/comments.js'
import type { FlowDefinition } from '../engine/definition.js'
import { GRANT_CHANGE_TYPE } from '../engine/grants.js'
import type { Instance } from '../engine/instance.js'
import type { ProjectedInstance } from '../engine/instances.js'
import { deprovisionedOf, USER_DEPROVISIONED, USER_PROVISIONED } from '../engine/membership.js'
import type { Event, Log } from '../engine/operation.js'
import { mayRead } from '../engine/status.js'
import { TEAM_CHANGE_TYPE } from '../engine/teams.js'
import { withAgents } from './agents.js'
import {
  type EventRow,
  eventOf,
  listPrincipals,
  type Principal,
  readDisplayNames,
  readInstanceValues,
} from './db.js'
import { type ActingPrincipal, grantsFor } from './intents.js'

/** One readable submission, as a route checked it. */
export type OpenInstance = {
  readonly log: Log
  readonly instance: ProjectedInstance
  readonly definition: FlowDefinition
  readonly grants: readonly Grant[]
  readonly principal: string
}

/** The conversation as the reader may see it, with how much of it is new to them. */
export async function readConversation(pool: Pool, open: OpenInstance) {
  const { instance, principal, log, grants, definition } = open
  const context = { flow: instance.flow, definition, log, grants }
  const comments = visibleComments(principal, instance, context)
  const seen = (await seenMarks(pool, principal, [instance.instanceId])).get(instance.instanceId)
  const starter = instance.starter ?? ''
  const people = comments.flatMap((comment) => [comment.actor, ...comment.mentions])
  return {
    comments: comments.map((comment) => ({
      ...withAgents(log, comment),
      ...(comment.actor === principal ? { correctUntil: comment.at + CORRECTION_MS } : {}),
    })),
    names: Object.fromEntries(await readDisplayNames(pool, [...new Set([starter, ...people])])),
    starter,
    restrict: decides(principal, instance, context),
    unseen: unseenComments(principal, instance, comments, seen ?? 0),
  }
}

/** The people who may read the submission, the ones on it first: whom a comment may name (I8). */
export async function readReaders(pool: Pool, open: OpenInstance) {
  const { instance, principal, log, definition } = open
  const configuration = log.filter((event) => CONFIGURATION.has(event.type))
  const gone = deprovisionedOf(configuration)
  const near = new Set([
    instance.starter,
    ...instance.assignees.flatMap((assignee) => assignee.members),
    ...commentsOf(log, instance.instanceId).map((comment) => comment.actor),
  ])
  return (await listPrincipals(pool))
    .flatMap((person) => {
      if (person.id === principal || person.displayName === '' || gone.has(person.id)) return []
      const context = {
        flow: instance.flow,
        definition,
        log,
        grants: grantsFor(configuration, person),
      }
      // `instance` holds what every stand-in has on it (AS-8), so a comment can name them.
      if (!mayRead(person.id, instance, context)) return []
      return [
        {
          id: person.id,
          displayName: person.displayName,
          decides: decides(person.id, instance, context),
        },
      ]
    })
    .sort(
      (a, b) =>
        Number(near.has(b.id)) - Number(near.has(a.id)) ||
        a.displayName.localeCompare(b.displayName)
    )
}

const CONFIGURATION: ReadonlySet<string> = new Set([
  GRANT_CHANGE_TYPE,
  TEAM_CHANGE_TYPE,
  USER_DEPROVISIONED,
  USER_PROVISIONED,
])

/** The people a comment may name, from the profile cache without the deprovisioned ones (ID-4, ID-5). */
export async function personSource(
  pool: Pool,
  log: Log
): Promise<(id: string) => ActingPrincipal | undefined> {
  const gone = deprovisionedOf(log)
  const people = new Map<string, Principal>(
    (await listPrincipals(pool)).map((person) => [person.id, person])
  )
  return (id) => (gone.has(id) ? undefined : people.get(id))
}

/** What an unread count needs of one submission; the caller has authorized its read. */
export type CountedInstance = {
  readonly instance: Instance
  readonly flow: string
  readonly definition: FlowDefinition
}

/** The comments of one submission that a person may read, and how many of them are new to them. */
export type CommentCount = { readonly comments: number; readonly newComments?: number }

/** What the row of a submission says of its conversation (VT-8, A4, I8), for each that has one. */
export async function commentCounts(
  pool: Pool,
  principal: string,
  grants: readonly Grant[],
  instances: ReadonlyMap<string, CountedInstance>
): Promise<ReadonlyMap<string, CommentCount>> {
  const events = await readCommentEvents(pool, [...instances.keys()])
  const seen = await seenMarks(pool, principal, [...events.keys()])
  // A comment about a field is new only to a person who sees the field, which
  // the rules decide on the values (FM-2); a list loads none of its own.
  const values = await readInstanceValues(
    pool,
    [...events].flatMap(([id, log]) => (log.some((event) => event.payload.about) ? [id] : []))
  )
  const counts = new Map<string, CommentCount>()
  for (const [id, log] of events) {
    const counted = instances.get(id)
    if (counted === undefined) continue
    const { flow, definition } = counted
    const instance = { ...counted.instance, values: values.get(id) ?? counted.instance.values }
    const visible = readableOf(principal, commentsOf(log, id), instance, {
      flow,
      definition,
      log,
      grants,
    })
    const unseen = unseenComments(principal, instance, visible, seen.get(id) ?? 0)
    if (visible.length === 0) continue
    counts.set(id, {
      comments: visible.length,
      ...(unseen > 0 ? { newComments: unseen } : {}),
    })
  }
  return counts
}

/** Record how far a person has read. The mark never moves back. */
export async function markSeen(
  pool: Pool,
  principal: string,
  instanceId: string,
  seq: number
): Promise<void> {
  await pool.query(
    `insert into comment_reads (principal, instance_id, seq) values ($1, $2, $3)
     on conflict (principal, instance_id) do update
       set seq = greatest(comment_reads.seq, excluded.seq)`,
    [principal, instanceId, seq]
  )
}

async function seenMarks(
  pool: Pool,
  principal: string,
  instanceIds: readonly string[]
): Promise<ReadonlyMap<string, number>> {
  if (instanceIds.length === 0) return new Map()
  const result = await pool.query<{ instance_id: string; seq: string }>(
    `select instance_id, seq from comment_reads
     where principal = $1 and instance_id = any($2::text[])`,
    [principal, instanceIds]
  )
  return new Map(result.rows.map((row) => [row.instance_id, Number(row.seq)]))
}

/** The comment events of some submissions, by submission, in log order. */
async function readCommentEvents(
  pool: Pool,
  instanceIds: readonly string[]
): Promise<ReadonlyMap<string, readonly Event[]>> {
  if (instanceIds.length === 0) return new Map()
  const result = await pool.query<EventRow>(
    `select seq, operation_id, type, at, received_at, actor, via, payload from events
     where payload->>'instanceId' = any($1::text[]) and type = any($2::text[])
     order by seq`,
    [instanceIds, [COMMENT_ADDED, COMMENT_CORRECTED]]
  )
  const events = new Map<string, Event[]>()
  for (const row of result.rows) {
    const id = String(row.payload.instanceId)
    const own = events.get(id) ?? []
    own.push(eventOf(row))
    events.set(id, own)
  }
  return events
}
