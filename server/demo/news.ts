// VT-11, DE-4, ADR 0027: what the people of the demo have not read yet. Six
// months of history would arrive as news, so everybody has read the past. What
// stays unread is recent and still true: a task that waits, an answer to a
// request. Nothing that somebody has worked on since is news to them.

import type { ProjectedInstance } from '../../engine/instances.js'
import { type Notification, notificationsOf } from '../../engine/notifications.js'
import type { Event, Log } from '../../engine/operation.js'
import { INSTANCE_STARTED } from '../../engine/submission.js'

/** The reading of one person: up to an operation, and the later ones that they read too. */
export type PersonNews = {
  readonly person: string
  /** The operation up to which everything is read. */
  readonly through: string
  readonly read: readonly string[]
}

/** The kinds that ask a person to act, so they are news as long as the task waits for them. */
const TASKS: ReadonlySet<string> = new Set(['assigned', 'reassigned', 'reminder', 'overdue'])

/** How far back something is news, and how far for a person with little of it. */
const RECENT_MS = 5 * 24 * 3_600_000
const LONGER_MS = 21 * 24 * 3_600_000
const FEWEST = 3

/** What each person has read of the history. */
export function newsOf(
  log: Log,
  instances: readonly ProjectedInstance[],
  people: readonly string[]
): readonly PersonNews[] {
  const starters = new Map<string, string>()
  const told = new Map<string, Notification[]>()
  /** The last act of a person on a request, as the seq of its event. */
  const acted = new Map<string, number>()
  const requestAt = (seq: number): string | undefined => {
    const id = log[seq - 1]?.payload.instanceId
    return typeof id === 'string' ? id : undefined
  }
  for (const event of log) {
    const { instanceId } = event.payload
    if (typeof instanceId === 'string' && event.actor !== undefined) {
      if (event.type === INSTANCE_STARTED) starters.set(instanceId, event.actor)
      acted.set(`${event.actor} ${instanceId}`, event.seq)
    }
    const messages = notificationsOf(event, {
      starterOf: (id) => starters.get(id),
      instanceAt: requestAt,
    })
    for (const one of messages) {
      const own = told.get(one.to)
      if (own === undefined) told.set(one.to, [one])
      else own.push(one)
    }
  }
  const byId = new Map(instances.map((instance) => [instance.instanceId, instance]))
  const last = log.at(-1)
  if (last === undefined) return []

  /** Whether the message still says something that the person does not know. */
  const holds = (one: Notification, since: number): boolean => {
    const instance = byId.get(one.instanceId)
    if (instance === undefined || one.event.at < last.at - since) return false
    if ((acted.get(`${one.to} ${one.instanceId}`) ?? 0) > one.event.seq) return false
    const open = instance.done !== true && instance.withdrawal === undefined
    if (one.kind === 'returned') return open && instance.submitted === false
    if (!TASKS.has(one.kind)) return true
    return (
      open &&
      one.step === instance.currentStep &&
      (instance.holder === undefined || instance.holder === one.to)
    )
  }

  return people.map((person, index) => {
    const own = (told.get(person) ?? []).toReversed()
    const freshSince = (since: number): readonly Notification[] => {
      const asked = new Set<string>()
      return own.filter((one) => {
        // The last word on a request is enough.
        if (asked.has(one.instanceId) || !holds(one, since)) return false
        asked.add(one.instanceId)
        return true
      })
    }
    const recent = freshSince(RECENT_MS)
    const fresh = recent.length < FEWEST ? freshSince(LONGER_MS).slice(0, FEWEST) : recent
    const unread = fresh.slice(0, 4 + ((index * 3) % 5))
    const first: Event = unread.at(-1)?.event ?? last
    const through = log[(unread.length === 0 ? last.seq : first.seq - 1) - 1] ?? last
    const kept = new Set(unread.map((one) => one.id))
    return {
      person,
      through: through.operationId,
      read: own
        .filter((one) => one.event.seq > through.seq && !kept.has(one.id))
        .map((one) => one.id),
    }
  })
}
