// VT-11, SE-1, I3, I4, I8, I14, ADR 0027: the notifications of a person, their
// unread marks and how they want to hear of each kind.
//
// The engine says whom an event concerns (engine/notifications.ts). The server
// folds that once over the log and then over what is new. Each answer authorizes
// the request behind a notification again, so a person who may no longer read it
// reads nothing about it (I8).

import type { Hono } from 'hono'
import type { Pool } from 'pg'
import { authorize } from '../engine/authorize.js'
import {
  changeNotificationChoices,
  hasEmail,
  hasProductNotice,
  isRequired,
  kindOfMessage,
  NOTIFICATION_KINDS,
  type Notification,
  type NotificationChoice,
  type NotificationChoices,
  type NotificationKind,
  notificationChoices,
  notificationsOf,
  readableNotification,
  SETTING_CHANGE_TYPE,
} from '../engine/notifications.js'
import type { Event, Log } from '../engine/operation.js'
import { mayBeAbsent } from '../engine/readable.js'
import { INSTANCE_STARTED } from '../engine/submission.js'
import { type AgentRef, agentRef } from './agents.js'
import { appendOperation, type Principal, readEventsOfTypes, readHead, readLog } from './db.js'
import type { Door } from './door.js'
import { newOperationId } from './ids.js'
import { eventsFor, readerOf } from './reader.js'
import { type RequestIndex, readRequests } from './requests.js'
import { rightsNow } from './standing.js'

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100
const MAX_IDS = 200

/** The type that a client reads when its own marks moved; it is on no log. */
export const NOTIFICATIONS_READ = 'notifications.read'

/* ---- The fold ------------------------------------------------------------ */

type Folded = {
  log: Log
  starters: Map<string, string>
  people: Map<string, Notification[]>
}

const folds = new WeakMap<Pool, Folded>()

/** The notifications of everybody, folded from the log and kept up to date (I4). */
function foldOf(pool: Pool, log: Log): Folded {
  const held = folds.get(pool)
  const last = held?.log.at(-1)
  // The log only grows. Another one under the same pool is folded from its start.
  const grew = last === undefined || log[(held?.log.length ?? 0) - 1] === last
  const fold: Folded =
    held !== undefined && grew ? held : { log: [], starters: new Map(), people: new Map() }
  for (let index = fold.log.length; index < log.length; index += 1) {
    const event = log[index] as Event
    for (const one of recipientsIn(event, fold.starters, log)) {
      const own = fold.people.get(one.to)
      if (own === undefined) fold.people.set(one.to, [one])
      else own.push(one)
    }
  }
  fold.log = log
  folds.set(pool, fold)
  return fold
}

function recipientsIn(
  event: Event,
  starters: Map<string, string>,
  log: Log
): readonly Notification[] {
  const { instanceId } = event.payload
  if (event.type === INSTANCE_STARTED && typeof instanceId === 'string' && event.actor) {
    if (!starters.has(instanceId)) starters.set(instanceId, event.actor)
  }
  return notificationsOf(event, {
    starterOf: (id) => starters.get(id),
    instanceAt: (seq) => {
      const id = log.find((earlier) => earlier.seq === seq)?.payload.instanceId
      return typeof id === 'string' ? id : undefined
    },
  })
}

/** Who a new event tells something that they want to see in the product. */
export async function peopleToTell(pool: Pool, event: Event): Promise<readonly string[]> {
  const log = await readLog(pool)
  const { starters } = foldOf(pool, log)
  const told = recipientsIn(event, starters, log)
  return [
    ...new Set(told.filter((one) => choicesOf(log, one.to)[one.kind].inApp).map((one) => one.to)),
  ]
}

function choicesOf(log: Log, person: string): NotificationChoices {
  return notificationChoices(log, person)
}

/* ---- What one person reads ------------------------------------------------ */

type Read = {
  /** What the person may read and wants to see, the newest first. */
  readonly items: readonly Notification[]
  readonly isRead: (one: Notification) => boolean
  /** One of the items with the words that the person may read (ADR 0021). */
  readonly readAs: (one: Notification) => Notification
  /** What a request is about for the person; the title of the form when they may not read it (I8). */
  readonly subjectOf: (id: string) => string
  readonly requests: RequestIndex
  readonly agentOf: (id: string | undefined) => AgentRef | undefined
}

async function readFor(pool: Pool, reader: Principal): Promise<Read> {
  const [log, requests, marks] = await Promise.all([
    readLog(pool),
    readRequests(pool),
    readMarks(pool, reader.id),
  ])
  const own = foldOf(pool, log).people.get(reader.id) ?? []
  const choices = choicesOf(log, reader.id)
  const self = readerOf(reader, log, await rightsNow(pool, log, Date.now(), reader.id))
  const readable = new Map<string, boolean>()
  const mayRead = (id: string): boolean => {
    const known = readable.get(id) ?? requests.mayRead(self, id)
    readable.set(id, known)
    return known
  }
  // The owner of a form routes a request that reached nobody, also one whose
  // answers they may not read (I10, AS-5), as the Unroutable queue lets them.
  const owns = (id: string): boolean => {
    const flow = requests.get(id)?.flow
    return flow !== undefined && authorize(self.grants, 'task.reassign', `flow:${flow}`)
  }
  const wanted = own.filter(
    (one) =>
      choices[one.kind].inApp &&
      (mayRead(one.instanceId) || (one.kind === 'unroutable' && owns(one.instanceId)))
  )
  // What an event says to this person needs more than the request (ADR 0021): a
  // comment may be for the people who decide, or about a field they do not see.
  const shownEvent = eventsFor(self, log)
  // Only a comment can be absent, so the others need no look until a page shows them.
  const items = wanted.filter(({ event }) => !mayBeAbsent(event) || shownEvent(event))
  return {
    items: items.reverse(),
    readAs: (one) => readableNotification(one, shownEvent) ?? one,
    isRead: (one) => one.event.seq <= marks.through || marks.ids.has(one.id),
    subjectOf: (id) =>
      mayRead(id) ? requests.subjectFor(self, id) : requests.titleOf(requests.get(id)?.flow ?? ''),
    requests,
    agentOf: (id) => agentRef(log, id),
  }
}

async function readMarks(pool: Pool, person: string) {
  const [through, ids] = await Promise.all([
    pool.query<{ seq: string | null }>(
      "select max(seq) as seq from notification_marks where principal in ($1, '*')",
      [person]
    ),
    pool.query<{ id: string }>('select id from notification_reads where principal = $1', [person]),
  ])
  return {
    through: Number(through.rows[0]?.seq ?? 0),
    ids: new Set(ids.rows.map((row) => row.id)),
  }
}

/** How many notifications one person has not read (VT-11). */
export async function countUnread(pool: Pool, reader: Principal): Promise<number> {
  return unreadOf(await readFor(pool, reader))
}

function unreadOf(read: Read): number {
  return read.items.reduce((count, one) => count + (read.isRead(one) ? 0 : 1), 0)
}

function shown(one: Notification, { requests, isRead, subjectOf, agentOf }: Read) {
  const { event, instanceId } = one
  const agent = agentOf(event.via)
  const entry = requests.get(instanceId)
  const flowSlug = entry?.flow ?? ''
  return {
    id: one.id,
    seq: event.seq,
    at: event.at,
    kind: one.kind,
    read: isRead(one),
    request: {
      id: instanceId,
      number: entry?.number ?? instanceId,
      subject: subjectOf(instanceId),
      flowSlug,
      flowTitle: requests.titleOf(flowSlug),
    },
    ...(one.step === undefined ? {} : { step: one.step }),
    ...(one.standsFor === undefined
      ? {}
      : {
          standsFor: {
            id: one.standsFor,
            displayName: requests.nameOf(one.standsFor) ?? one.standsFor,
          },
        }),
    ...(one.parts === undefined ? {} : { parts: one.parts }),
    ...(one.approved === undefined ? {} : { partApproved: one.approved }),
    ...requests.labelsOf(instanceId, one.step, one.outcome, one.parts),
    ...(event.actor === undefined
      ? {}
      : {
          actor: { id: event.actor, displayName: requests.nameOf(event.actor) ?? event.actor },
        }),
    ...(agent === undefined ? {} : { agent }),
    ...(one.outcome === undefined ? {} : { outcome: one.outcome }),
    ...(one.result === undefined ? {} : { result: one.result }),
    ...(one.comment === undefined ? {} : { comment: one.comment }),
  }
}

function preferencesBody(choices: NotificationChoices) {
  return {
    notifications: NOTIFICATION_KINDS.map((kind) => ({
      kind,
      ...choices[kind],
      emailAvailable: hasEmail(kind),
      inAppAvailable: hasProductNotice(kind),
      required: isRequired(kind),
    })),
  }
}

/** Read the body of `PUT /me/preferences`, or say why it is refused. */
function readChoices(body: Record<string, unknown> | undefined, held: NotificationChoices) {
  const list = body?.notifications
  if (!Array.isArray(list)) return 'the body needs a list of notifications'
  const choices: Partial<Record<NotificationKind, NotificationChoice>> = {}
  for (const entry of list as readonly Record<string, unknown>[]) {
    const kind = NOTIFICATION_KINDS.find((known) => known === entry?.kind)
    if (kind === undefined) return `a kind is one of ${NOTIFICATION_KINDS.join(', ')}`
    const { inApp = held[kind].inApp, email = held[kind].email } = entry
    if (typeof inApp !== 'boolean' || typeof email !== 'boolean') {
      return `${kind}: inApp and email are true or false`
    }
    if (!inApp && isRequired(kind)) {
      return `${kind} always shows in the product, so that no request is lost (I10)`
    }
    if (inApp && !hasProductNotice(kind)) return `${kind}: only an email tells of it`
    if (email && !hasEmail(kind)) return `${kind}: the product sends no email of this kind`
    choices[kind] = { inApp, email }
  }
  return choices
}

/* ---- The routes ------------------------------------------------------------ */

export function mountNotifications(app: Hono, door: Door): void {
  const { pool } = door

  app.get('/api/v1/notifications', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    const kind = c.req.query('kind')
    if (kind !== undefined && !NOTIFICATION_KINDS.includes(kind as NotificationKind)) {
      return c.json({ error: `kind is one of ${NOTIFICATION_KINDS.join(', ')}` }, 400)
    }
    const limit = Number(c.req.query('limit') ?? DEFAULT_LIMIT)
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return c.json({ error: `limit is a whole number from 1 to ${MAX_LIMIT}` }, 400)
    }
    const before = Number(c.req.query('before') ?? Number.MAX_SAFE_INTEGER)
    if (!Number.isSafeInteger(before) || before < 1) {
      return c.json({ error: 'before is the seq of a notification' }, 400)
    }
    const onlyUnread = ['1', 'true'].includes(c.req.query('unread') ?? '')
    const { principal } = entered.caller
    const read = await readFor(pool, principal)
    const matching = read.items.filter(
      (one) =>
        one.event.seq < before &&
        (kind === undefined || one.kind === kind) &&
        !(onlyUnread && read.isRead(one))
    )
    // Two notifications of one event stay on one page, because `before` names the event.
    const last = matching[limit - 1]?.event.seq
    const page = matching.filter((one, index) => index < limit || one.event.seq === last)
    return c.json({
      items: page.map((one) => shown(read.readAs(one), read)),
      unread: unreadOf(read),
      ...(page.length < matching.length && last !== undefined ? { nextBefore: last } : {}),
    })
  })

  app.get('/api/v1/notifications/count', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    return c.json({ unread: unreadOf(await readFor(pool, entered.caller.principal)) })
  })

  app.post('/api/v1/notifications/read', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { principal } = entered.caller
    const { ids, through } = (await door.body(c)) ?? {}
    const head = await readHead(pool)
    if (Array.isArray(ids) && ids.length <= MAX_IDS && ids.every((id) => typeof id === 'string')) {
      const own = new Set((await readFor(pool, principal)).items.map((one) => one.id))
      await pool.query(
        `insert into notification_reads (principal, id) select $1, unnest($2::text[])
         on conflict do nothing`,
        [principal.id, ids.filter((id) => own.has(id))]
      )
    } else if (typeof through === 'number' && Number.isInteger(through) && through >= 0) {
      // A mark past the log would hide what comes next. It never moves back.
      await pool.query(
        `insert into notification_marks (principal, seq) values ($1, $2)
         on conflict (principal) do update
           set seq = greatest(notification_marks.seq, excluded.seq)`,
        [principal.id, Math.min(through, head)]
      )
    } else {
      return c.json({ error: `the body needs through, or ids, at most ${MAX_IDS}` }, 400)
    }
    door.tell(principal.id, { seq: head, eventType: NOTIFICATIONS_READ })
    return c.json({ unread: unreadOf(await readFor(pool, principal)) })
  })

  app.get('/api/v1/me/preferences', async (c) => {
    const entered = await door.enter(c)
    if ('refusal' in entered) return entered.refusal
    return c.json(preferencesBody(choicesOf(await readLog(pool), entered.caller.principal.id)))
  })

  app.put('/api/v1/me/preferences', async (c) => {
    const entered = await door.enter(c, 'change')
    if ('refusal' in entered) return entered.refusal
    const { id } = entered.caller.principal
    const choices = readChoices(await door.body(c), choicesOf(await readLog(pool), id))
    if (typeof choices === 'string') return c.json({ error: choices }, 400)
    if (Object.keys(choices).length > 0) {
      const deps = { clock: () => Date.now(), ids: () => newOperationId() }
      await appendOperation(pool, changeNotificationChoices(choices, id, deps))
    }
    return c.json(preferencesBody(choicesOf(await readLog(pool), id)))
  })
}

/* ---- The worker ------------------------------------------------------------- */

/** One message that the worker is about to send. */
export type PendingMessage = {
  readonly id: string
  readonly effect: string
  readonly eventType: string
  readonly to: unknown
}

/**
 * The messages whose reader turned the email of that kind off (SE-1, I14). `store`
 * is the client of the open transaction, because a second connection may never come.
 */
export async function unwantedMessages(
  store: Pick<Pool, 'query'>,
  messages: readonly PendingMessage[]
): Promise<ReadonlySet<string>> {
  if (messages.length === 0) return new Set()
  const settings = await readEventsOfTypes(store, [SETTING_CHANGE_TYPE])
  const choices = new Map<string, NotificationChoices>()
  return new Set(
    messages.flatMap(({ id, effect, eventType, to }) => {
      const kind = kindOfMessage(effect, eventType)
      if (kind === undefined || typeof to !== 'string') return []
      const chosen = choices.get(to) ?? notificationChoices(settings, to)
      choices.set(to, chosen)
      return chosen[kind].email ? [] : [id]
    })
  )
}
