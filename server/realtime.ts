import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Pool, PoolClient } from 'pg'
import { type WebSocket, WebSocketServer } from 'ws'
import { isRestricted } from '../engine/comments.js'
import type { Event } from '../engine/operation.js'
import { isPreparation } from '../engine/prepare.js'
import { flowOf } from '../engine/timeline.js'
import { DRAFT_CHANNEL, LOG_CHANNEL, readEventsAfter } from './db.js'

// Issue #260, RT-1, RT-2, DX-2, I8, ADR 0006: the realtime channel. The
// server notifies and the client reads: a `changed` message names the seq,
// the type and the instance or the flow of a new event, never its payload,
// so every read stays on the authorized HTTP API. A subscription is
// authorized when it is opened, through the same reads the API uses. The
// hub is one in-memory registry per process; the log is the bus between
// processes: every append notifies `coforms_log` through PostgreSQL, and
// each process reads the events after the last seq it published. The
// protocol is `schemas/realtime/v1.json`; the server speaks the current
// version and the previous one and tells an older client to reload.

/** The protocol versions this server speaks (MVP.md 9.3): the current one and the previous one. */
export const SUPPORTED_PROTOCOLS: readonly number[] = [1]

/**
 * What a subscription names: one instance, one flow, or what concerns one person,
 * their tasks and their notifications (VT-1, VT-11). A client says `person: "me"`,
 * and the server knows who that is.
 */
export type Scope =
  | { readonly instance: string }
  | { readonly flow: string }
  | { readonly person: string }

/** The one thing that a message to a person says of an event (I8): read your lists again. */
export const INBOX_CHANGED = 'inbox.changed'

/** The events that concern no person: a value somebody types, and a record of a call. */
const CONCERNS_NOBODY = new Set(['draft.edited@1', 'connector.called@1'])

/** One person on the channel (ID-4): the id and the name the messages show, and the groups the reads authorize with. */
export type Person = {
  readonly id: string
  readonly displayName: string
  readonly groups: readonly string[]
}

/** The person as a message shows it (DX-2): the id and the display name, nothing else. */
function shown(person: Person): { readonly id: string; readonly displayName: string } {
  return { id: person.id, displayName: person.displayName }
}

/** What the hub needs from the server (I8): who a connection is, and what it may read. */
export type HubDeps = {
  readonly authenticate: (headers: Headers) => Promise<Person | undefined>
  /** `ok` when the person may read the scope, `missing` when the log does not hold it, `refused` otherwise. */
  readonly authorize: (person: Person, scope: Scope) => Promise<'ok' | 'missing' | 'refused'>
  /** Whether the person may know of one restricted event of a scope they read (VT-8, I8). */
  readonly receives?: (person: Person, event: Event) => Promise<boolean>
  /** The people whose tasks an event moved or whom it tells something (VT-1, VT-11); read only while somebody listens. */
  readonly concerns?: (event: ChangedEvent) => Promise<readonly string[]>
  /** The current log position (I4). */
  readonly head: () => Promise<number>
}

/** One message the server sends (schemas/realtime/v1.json). */
export type ServerMessage = Record<string, unknown> & { readonly type: string }

/** How many pointer updates one connection may send in a burst, and how many a second after it (#294). */
const POINTER_BURST = 10
const POINTER_PER_SECOND = 25

/** The largest message that a client may send, in bytes (#260). */
const MAX_MESSAGE_BYTES = 4096

/** How many messages of any kind one connection may send in a burst, and how many a second after it. */
const MESSAGE_BURST = 400
const MESSAGES_PER_SECOND = 60

/** How many scopes one connection may follow, and how many connections one person may hold. */
const MAX_SUBSCRIPTIONS = 32
const MAX_CONNECTIONS = 200

/** How often an open connection proves again who it is and what it may read (ID-5, I8). */
export const RECHECK_MS = 30_000

/** The longest name of an element that a presence or a pointer may carry (#294). */
const MAX_ELEMENT_NAME = 200

/** One listener of a scope: an SSE stream or a WebSocket connection. */
type Listener = (message: ServerMessage) => void

/** A budget of messages: a burst, then so many a second. `take` answers false when it is spent. */
function budget(burst: number, perSecond: number): { readonly take: () => boolean } {
  let tokens = burst
  let refilled = Date.now()
  return {
    take: () => {
      const now = Date.now()
      tokens = Math.min(burst, tokens + ((now - refilled) / 1000) * perSecond)
      refilled = now
      if (tokens < 1) return false
      tokens -= 1
      return true
    },
  }
}

/** What a change notification reads of an event. */
type ChangedEvent = Pick<Event, 'seq' | 'type' | 'payload'> & Partial<Event>

/** One connection's presence on a scope. */
type Presence = { readonly person: Person; readonly where?: string }

/** One person as presence shows it (RT-2). */
type Shown = { readonly id: string; readonly displayName: string; readonly where?: string }

/** A pointer position (schemas/realtime/v1.json), `null` for nowhere, or undefined when it is malformed (#294). */
function pointerOf(
  message: Record<string, unknown>
): { readonly at: string; readonly x: number; readonly y: number } | null | undefined {
  const { at, x, y } = message
  if (at === undefined && x === undefined && y === undefined) return null
  const inside = (value: unknown): value is number =>
    typeof value === 'number' && value >= 0 && value <= 1
  if (typeof at !== 'string' || at === '' || at.length > MAX_ELEMENT_NAME) return undefined
  return inside(x) && inside(y) ? { at, x, y } : undefined
}

/** The key of a scope in the registries. */
function keyOf(scope: Scope): string {
  if ('person' in scope) return `person:${scope.person}`
  return 'instance' in scope ? `instance:${scope.instance}` : `flow:${scope.flow}`
}

/** A scope as a message names it: a person only ever hears of themselves. */
function named(scope: Scope): Scope {
  return 'person' in scope ? { person: 'me' } : scope
}

/** The scope object of a message that names one, or undefined (DX-2). */
function scopeOf(message: Record<string, unknown>): Scope | undefined {
  const { instance, flow, person } = message
  if (person !== undefined) {
    return person === 'me' && instance === undefined && flow === undefined ? { person } : undefined
  }
  if (typeof instance === 'string' && instance !== '' && flow === undefined) return { instance }
  if (typeof flow === 'string' && flow !== '' && instance === undefined) return { flow }
  return undefined
}

/** The scopes an event touches: its instance, and its flow (VT-5, VT-6). */
export function scopesOfEvent(event: Pick<Event, 'type' | 'payload'>): readonly Scope[] {
  const scopes: Scope[] = []
  const instance = event.payload.instanceId
  if (typeof instance === 'string') scopes.push({ instance })
  const flow = flowOf(event as Event)
  if (flow !== undefined) scopes.push({ flow })
  return scopes
}

/** The change notification of one event (DX-2): the seq, the type and the scope, no payload (I8). */
function changedMessage(event: ChangedEvent, scope: Scope): ServerMessage {
  return { type: 'changed', seq: event.seq, eventType: event.type, ...named(scope) }
}

export type Hub = {
  /** Give the hub the server's authentication and authorization (I8). */
  readonly configure: (deps: HubDeps) => void
  /** Publish one new event of the log to the subscribers of its scopes. */
  readonly publish: (event: ChangedEvent) => void
  /** Tell the pages of one person that their notifications changed (VT-11). */
  readonly tell: (
    person: string,
    change: { readonly seq: number; readonly eventType: string }
  ) => void
  /** Listen to one scope as a person (the SSE fallback); the answer unsubscribes. */
  readonly subscribe: (scope: Scope, listener: Listener, person?: Person) => () => void
  /**
   * Serve one WebSocket connection of a signed-in person. `still` answers who
   * the connection is now; it closes when that is nobody or another person.
   */
  readonly connect: (
    socket: WebSocket,
    person: Person,
    still?: () => Promise<Person | undefined>
  ) => void
  /** How many WebSocket connections are open. */
  readonly connections: () => number
  /** Who is on a scope now (RT-2). */
  readonly presenceOf: (scope: Scope) => readonly Shown[]
  /** The server's dependencies, once configured. */
  readonly deps: () => HubDeps
}

/** One in-memory hub per process. */
export function createHub(): Hub {
  let deps: HubDeps | undefined
  const listeners = new Map<string, Map<object, { listener: Listener; person?: Person }>>()
  const presence = new Map<string, Map<object, Presence>>()
  // The WebSocket subscribers of a scope by connection: a pointer goes to
  // them, not to the SSE streams and not back to its sender (#294, I8).
  const pointers = new Map<string, Map<object, Listener>>()
  let open = 0
  /** The open connections of each person. */
  const held = new Map<string, number>()

  const required = (): HubDeps => {
    if (deps === undefined) throw new Error('realtime: the hub is not configured')
    return deps
  }

  const subscribe = (scope: Scope, listener: Listener, person?: Person): (() => void) => {
    const key = keyOf(scope)
    const held = listeners.get(key) ?? new Map()
    const owner = {}
    held.set(owner, { listener, ...(person === undefined ? {} : { person }) })
    listeners.set(key, held)
    return () => {
      held.delete(owner)
      if (held.size === 0) listeners.delete(key)
    }
  }

  const broadcast = (scope: Scope, message: ServerMessage): void => {
    for (const { listener } of listeners.get(keyOf(scope))?.values() ?? []) listener(message)
  }

  /**
   * Tell only the listeners that may know of a restricted event (VT-8, I8): a
   * notification without a payload would still say that something was written.
   */
  const inform = async (scope: Scope, event: ChangedEvent): Promise<void> => {
    const { receives } = required()
    const message = changedMessage(event, scope)
    for (const { listener, person } of [...(listeners.get(keyOf(scope))?.values() ?? [])]) {
      if (person === undefined || receives === undefined) continue
      const allowed = await receives(person, event as Event).catch(() => false)
      if (allowed) listener(message)
    }
  }

  const presenceOf = (scope: Scope): readonly Shown[] =>
    [...(presence.get(keyOf(scope))?.values() ?? [])].map((entry) => ({
      ...shown(entry.person),
      ...(entry.where === undefined ? {} : { where: entry.where }),
    }))

  const presenceMessage = (scope: Scope): ServerMessage => ({
    type: 'presence',
    ...scope,
    people: presenceOf(scope),
  })

  const setPresence = (owner: object, scope: Scope, entry: Presence | undefined): void => {
    const key = keyOf(scope)
    const map = presence.get(key) ?? new Map<object, Presence>()
    if (entry === undefined) map.delete(owner)
    else map.set(owner, entry)
    if (map.size === 0) presence.delete(key)
    else presence.set(key, map)
    broadcast(scope, presenceMessage(scope))
  }

  const point = (owner: object, scope: Scope, person: Person, position: object): void => {
    const message = { type: 'pointer', ...scope, person: shown(person), ...position }
    for (const [connection, listener] of pointers.get(keyOf(scope)) ?? []) {
      if (connection !== owner) listener(message)
    }
  }

  const tell: Hub['tell'] = (person, { seq, eventType }) =>
    broadcast({ person }, { type: 'changed', seq, eventType, person: 'me' })

  /** Tell the people whom an event concerns that something of theirs changed, and never what (I8). */
  const tellConcerned = async (event: ChangedEvent): Promise<void> => {
    if (CONCERNS_NOBODY.has(event.type)) return
    if (![...listeners.keys()].some((key) => key.startsWith('person:'))) return
    const { concerns, receives } = required()
    const message = { type: 'changed', seq: event.seq, eventType: INBOX_CHANGED, person: 'me' }
    // Whoever may not read a comment does not learn that one was written (VT-8).
    const secret = event.type.startsWith('comment.') || isPreparation(event.type)
    for (const id of new Set(await concerns?.(event))) {
      for (const { listener, person } of [...(listeners.get(`person:${id}`)?.values() ?? [])]) {
        if (!secret || (person && (await receives?.(person, event as Event)))) listener(message)
      }
    }
  }

  const publish = (event: ChangedEvent): void => {
    // A lost message costs nothing: the page reads its lists again when it is opened.
    void tellConcerned(event).catch(() => undefined)
    for (const scope of scopesOfEvent(event)) {
      // A comment may be for the people who decide, or about a field that not everyone
      // sees, and a prepared decision is for the people who can take the task.
      const secret =
        isRestricted(event) || event.type.startsWith('comment.') || isPreparation(event.type)
      if (secret) void inform(scope, event)
      else broadcast(scope, changedMessage(event, scope))
    }
  }

  const connect: Hub['connect'] = (socket, person, still) => {
    if ((held.get(person.id) ?? 0) >= MAX_CONNECTIONS) {
      socket.close(1008, 'too many connections')
      return
    }
    held.set(person.id, (held.get(person.id) ?? 0) + 1)
    open += 1
    const owner = {}
    const subscriptions = new Map<string, { scope: Scope; off: () => void }>()
    let greeted = false
    const send = (message: ServerMessage): void => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
    }
    // A pointer over its budget is dropped (#294). A connection over the budget
    // of all messages is closed: no page sends that many.
    const pointer = budget(POINTER_BURST, POINTER_PER_SECOND)
    const messages = budget(MESSAGE_BURST, MESSAGES_PER_SECOND)
    /** Listen to a scope: its changes and presence, and the pointers of the others. */
    const join = (scope: Scope): (() => void) => {
      const off = subscribe(scope, send, person)
      const key = keyOf(scope)
      const others = pointers.get(key) ?? new Map<object, Listener>()
      others.set(owner, send)
      pointers.set(key, others)
      return () => {
        off()
        others.delete(owner)
        if (others.size === 0) pointers.delete(key)
      }
    }
    const refuse = (reason: string, scope?: Scope): void =>
      send({ type: 'refused', ...(scope === undefined ? {} : named(scope)), reason })
    const leave = (): void => {
      for (const { scope, off } of subscriptions.values()) {
        off()
        if (presence.get(keyOf(scope))?.has(owner)) setPresence(owner, scope, undefined)
      }
      subscriptions.clear()
    }
    /** Drop what the person may no longer read, and the connection of a session that ended. */
    const recheck = async (): Promise<void> => {
      const now = still === undefined ? person : await still()
      if (now?.id !== person.id) {
        socket.close(1008, 'the session ended')
        return
      }
      for (const [key, { scope, off }] of [...subscriptions]) {
        if ((await required().authorize(now, scope)) === 'ok') continue
        off()
        subscriptions.delete(key)
        if (presence.get(key)?.has(owner)) setPresence(owner, scope, undefined)
        refuse('not readable', scope)
      }
    }
    // A read that fails decides nothing; the next round asks again.
    const rechecking = setInterval(() => void recheck().catch(() => undefined), RECHECK_MS)
    socket.on('close', () => {
      clearInterval(rechecking)
      open -= 1
      const left = (held.get(person.id) ?? 1) - 1
      if (left === 0) held.delete(person.id)
      else held.set(person.id, left)
      leave()
    })
    socket.on('error', () => socket.close())
    socket.on('message', async (raw) => {
      if (!messages.take()) {
        socket.close(1008, 'too many messages')
        return
      }
      let message: Record<string, unknown>
      try {
        const parsed: unknown = JSON.parse(String(raw))
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
          throw new Error()
        message = parsed as Record<string, unknown>
      } catch {
        refuse('the message is not a JSON object')
        return
      }
      try {
        if (message.type === 'hello') {
          const protocol = message.protocol
          if (typeof protocol !== 'number' || !SUPPORTED_PROTOCOLS.includes(protocol)) {
            send({
              type: 'reload',
              supported: [...SUPPORTED_PROTOCOLS],
              reason: `the server speaks protocol version${SUPPORTED_PROTOCOLS.length === 1 ? '' : 's'} ${SUPPORTED_PROTOCOLS.join(', ')}`,
            })
            socket.close(1002, 'unsupported protocol version')
            return
          }
          greeted = true
          send({
            type: 'welcome',
            protocol,
            principal: shown(person),
            seq: await required().head(),
          })
          return
        }
        if (!greeted) {
          refuse('send hello first')
          return
        }
        if (message.type === 'ping') {
          send({ type: 'pong' })
          return
        }
        if (message.type === 'subscribe' || message.type === 'unsubscribe') {
          const asked = scopeOf(message)
          if (asked === undefined) {
            refuse('a subscription names one instance, one flow, or yourself as person me')
            return
          }
          const scope = 'person' in asked ? { person: person.id } : asked
          const key = keyOf(scope)
          if (message.type === 'unsubscribe') {
            const held = subscriptions.get(key)
            if (held !== undefined) {
              held.off()
              subscriptions.delete(key)
              if (presence.get(key)?.has(owner)) setPresence(owner, scope, undefined)
            }
            return
          }
          if (!subscriptions.has(key) && subscriptions.size >= MAX_SUBSCRIPTIONS) {
            refuse(`a connection follows at most ${MAX_SUBSCRIPTIONS} scopes`, scope)
            return
          }
          const decision = await required().authorize(person, scope)
          // The connection may have closed in the meantime; nobody would leave the scope then.
          if (socket.readyState !== socket.OPEN) return
          if (decision !== 'ok') {
            refuse(decision === 'missing' ? 'not found' : 'not readable', scope)
            return
          }
          if (!subscriptions.has(key)) subscriptions.set(key, { scope, off: join(scope) })
          send({ type: 'subscribed', ...named(scope), seq: await required().head() })
          return
        }
        if (message.type === 'presence') {
          const scope = scopeOf(message)
          if (scope === undefined || 'person' in scope) {
            refuse('a presence names one instance or one flow')
            return
          }
          if (!subscriptions.has(keyOf(scope))) {
            refuse('subscribe before you say where you are', scope)
            return
          }
          const where =
            typeof message.where === 'string' ? message.where.slice(0, MAX_ELEMENT_NAME) : undefined
          setPresence(owner, scope, { person, ...(where === undefined ? {} : { where }) })
          return
        }
        if (message.type === 'pointer') {
          const scope = scopeOf(message)
          if (scope === undefined || 'person' in scope) {
            refuse('a pointer names one instance or one flow')
            return
          }
          // The subscription was authorized when it was opened (I8).
          if (!subscriptions.has(keyOf(scope))) {
            refuse('subscribe before you point', scope)
            return
          }
          const position = pointerOf(message)
          if (position === undefined) {
            refuse('a pointer names an element and a position from 0 to 1 inside it', scope)
            return
          }
          // Leaving always passes, so no pointer stays behind on a screen.
          if (position === null) point(owner, scope, person, {})
          else if (pointer.take()) point(owner, scope, person, position)
          return
        }
        refuse(`unknown message type ${String(message.type)}`)
      } catch (error) {
        refuse(error instanceof Error ? error.message : String(error))
      }
    })
  }

  return {
    configure: (next) => {
      deps = next
    },
    publish,
    tell,
    subscribe,
    connect,
    connections: () => open,
    presenceOf,
    deps: required,
  }
}

/** The path of the WebSocket channel (RT-1). */
export const REALTIME_PATH = '/api/v1/realtime'

/**
 * Serve the WebSocket channel on a Node server: an upgrade of the realtime
 * path is authenticated with the same headers as a request (the session
 * cookie, or a bearer token), and refused with 401 without a session.
 */
export function attachRealtime(server: Server, hub: Hub): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })
  server.on('upgrade', async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (request.url ?? '').split('?')[0]
    if (path !== REALTIME_PATH) {
      socket.destroy()
      return
    }
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers.set(name, value)
      else if (Array.isArray(value)) headers.set(name, value.join(', '))
    }
    // The upgrade fails while the person is looked up when the client leaves.
    socket.on('error', () => socket.destroy())
    const authenticate = (): Promise<Person | undefined> => hub.deps().authenticate(headers)
    let person: Person | undefined
    try {
      person = await authenticate()
    } catch {
      person = undefined
    }
    if (person === undefined) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n')
      socket.destroy()
      return
    }
    const who = person
    wss.handleUpgrade(request, socket, head, (ws) => hub.connect(ws, who, authenticate))
  })
}

/** How long to wait before the log is followed again after its connection was lost. */
const REFOLLOW_MS = 1000

/**
 * Follow the log across processes (ADR 0003): every append notifies the log
 * channel, and this process publishes each event after the last seq it saw,
 * so a write by another process or by the worker reaches the subscribers of
 * this one. A lost connection, as in a restart of PostgreSQL, is opened again
 * and the events since then are published. The answer stops following.
 */
export async function followLog(hub: Hub, pool: Pool): Promise<() => Promise<void>> {
  let last = await hub.deps().head()
  let stopped = false
  let client: PoolClient | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let draining: Promise<void> = Promise.resolve()

  const drain = (): Promise<void> => {
    draining = draining
      .then(async () => {
        // A demo that started again or came from a backup has another log, which
        // can be shorter. Its past is not news (ID-7).
        last = Math.min(last, await hub.deps().head())
        for (const event of await readEventsAfter(pool, last)) {
          last = Math.max(last, event.seq)
          hub.publish(event)
        }
      })
      // The next notification or the next connection reads the same events.
      .catch(() => undefined)
    return draining
  }
  // A save of a draft is no event yet (ADR 0022), and the others see it at once all the same.
  const saved = (flow: string | undefined): void => {
    if (flow) hub.publish({ seq: last, type: 'config.definition.changed@1', payload: { flow } })
  }
  const again = (): void => {
    if (stopped) return
    clearTimeout(retry)
    retry = setTimeout(() => void open().catch(again), REFOLLOW_MS)
  }
  const open = async (): Promise<void> => {
    const opened = await pool.connect()
    opened.on('notification', (message) => {
      if (message?.channel === DRAFT_CHANNEL) saved(message.payload)
      else void drain()
    })
    opened.once('error', (error) => {
      if (client !== opened) return
      client = undefined
      opened.release(error)
      again()
    })
    client = opened
    await opened.query(`listen ${LOG_CHANNEL}`)
    await opened.query(`listen ${DRAFT_CHANNEL}`)
    await drain()
  }

  await open()
  return async () => {
    stopped = true
    clearTimeout(retry)
    const held = client
    client = undefined
    // The connection listens, so it does not go back to the pool.
    held?.release(true)
    await draining
  }
}
