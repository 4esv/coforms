// AG-6, I8, I12: how a tool reaches CoForms, which is the public API and nothing
// else. The server hands in its own application and the CLI hands in the
// network; a tool cannot tell them apart, and it can do nothing that the API
// refuses to the key that it came with.

import { createHash } from 'node:crypto'
import type { JsonObject } from './protocol.js'
import { quoted } from './words.js'

export type Method = 'GET' | 'POST' | 'PUT'
export type Answer = { readonly status: number; readonly body: unknown }

/** One call of the public API with the credential of whoever runs the tool. */
export type Call = (method: Method, path: string, body?: unknown) => Promise<Answer>

/** What every tool stands on. The clock and the ids are injected (I6). */
export type Ground = {
  readonly call: Call
  readonly clock: () => number
  readonly ids: () => string
  /** The address that people open, without a slash at the end. */
  readonly origin: string
}

/** Where every intent goes (ADR 0010). */
const OPERATIONS = '/api/v1/operations'

/** A reason why a tool gives no result. A model reads it and corrects its call. */
export class Refusal extends Error {}

/**
 * One part of a path, as the caller of a tool gave it. Dots alone would lead to
 * another route, and half a character has no form in an address, so neither is a name.
 */
export function segment(name: string): string {
  if (/^\.{1,2}$/.test(name) || !name.isWellFormed()) {
    throw new Refusal(`Nothing was done. There is nothing with the name ${quoted(name)}.`)
  }
  return encodeURIComponent(name)
}

/** What the API answered instead of a result. */
export class ApiRefusal extends Refusal {
  readonly status: number
  readonly body: JsonObject
  constructor(status: number, body: JsonObject, writing = false) {
    super(sentenceOf(status, body, writing))
    this.status = status
    this.body = body
  }
}

export type Session = {
  readonly principal: { readonly id: string; readonly displayName: string; readonly email?: string }
  readonly organization?: string
  readonly inbox?: number
  /** The absences that run now in which the person stands in (AS-8). */
  readonly standsInFor?: readonly { readonly person: { readonly displayName: string } }[]
  readonly agent?: {
    readonly id: string
    readonly name: string
    readonly may: readonly string[]
    readonly flows: readonly string[]
    readonly expiresAt: number
  }
}

/** The API as the tools use it: a value, or a refusal that is thrown. */
export class Api {
  readonly ground: Ground
  #session: Promise<Session> | undefined
  #wrote = false
  constructor(ground: Ground) {
    this.ground = ground
  }

  async get<T>(path: string): Promise<T> {
    return this.#send('GET', path)
  }

  async send<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<T> {
    return this.#send(method, path, body)
  }

  async #send<T>(method: Method, path: string, body?: unknown): Promise<T> {
    // A check and a try are posts too, and they write nothing.
    const writing = method === 'PUT' || path === OPERATIONS
    const answer = await this.ground.call(method, path, body)
    if (answer.status >= 200 && answer.status < 300) {
      this.#wrote ||= writing
      return answer.body as T
    }
    throw new ApiRefusal(answer.status, isObject(answer.body) ? answer.body : {}, writing)
  }

  /** Whether a change of this tool call landed, whatever a later call answers. */
  get wrote(): boolean {
    return this.#wrote
  }

  /** The person and the key behind the calls. They stay the same for one credential. */
  whoAmI(): Promise<Session> {
    this.#session ??= this.get<Session>('/api/v1/session')
    return this.#session
  }

  link(path: string): string {
    return `${this.ground.origin}${path}`
  }

  /**
   * The id of one change (I1). With a `requestKey` it follows from the key, the
   * caller and what the change is about, so the same call again is the same
   * operation and the server applies it once.
   */
  async changeId(tool: string, about: string, requestKey: string | undefined): Promise<string> {
    if (requestKey === undefined) return this.ground.ids()
    const { principal, agent } = await this.whoAmI()
    return idFrom([tool, about, principal.id, agent?.id ?? '', requestKey])
  }

  /** Post one intent (ADR 0010) and answer the payload that the log now holds. */
  async change(id: string, type: string, payload: JsonObject): Promise<JsonObject> {
    const event = await this.send<{ readonly payload: JsonObject }>('POST', OPERATIONS, {
      id,
      type,
      at: this.ground.clock(),
      payload,
    })
    return event.payload
  }
}

/** A UUID (version 8) that follows from its parts. */
export function idFrom(parts: readonly string[]): string {
  const hash = createHash('sha256').update(JSON.stringify(parts)).digest()
  hash[6] = (hash[6] & 0x0f) | 0x80
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}

/**
 * Refuse a `requestKey` that named another change before. The server answers the
 * change that it holds, which is not the one that was asked for now.
 */
export function sameChange(asked: unknown, held: unknown, requestKey: string | undefined): void {
  if (requestKey === undefined || holds(held, asked)) return
  throw new Refusal(
    `Nothing was written. The requestKey "${requestKey}" was used before for something else. Give a new requestKey for a new change.`
  )
}

/** Whether a value holds everything of another one. */
function holds(held: unknown, asked: unknown): boolean {
  if (isObject(asked)) {
    return isObject(held) && Object.entries(asked).every(([key, value]) => holds(held[key], value))
  }
  return JSON.stringify(held) === JSON.stringify(asked)
}

const PLEASE_RETRY = 'Nothing was written. Try again in a minute.'
const LOOK_FIRST =
  'It may have been written or not. Look whether it is there before you repeat the call; with the same requestKey a repeated call is one change.'

/** An answer that is no result, as a sentence that says what to do next. */
function sentenceOf(status: number, body: JsonObject, writing: boolean): string {
  const said = plain(typeof body.error === 'string' ? body.error : '')
  if (status === 401) {
    return 'The key does not work: it ended, its date passed, or this installation takes no agents. A person has to make a new one.'
  }
  if (body.code === 'agent-refused') {
    const may = Array.isArray(body.may) ? ` This key may ${body.may.join(', ')}.` : ''
    return `${said}${/[.!?]$/.test(said) ? '' : '.'}${may} Do not look for another way; tell the person.`
  }
  // A condition of the form read an answer that is not there (FM-5).
  const unread = /var path (\S+) is not in the data/.exec(said)?.[1]
  if (unread !== undefined) {
    return `Nothing was done: a condition of the form reads the answer ${unread}, and there is none. Give it too.`
  }
  if (status === 429) return `${said}.`
  if (status >= 500) {
    return `${said === '' ? 'CoForms could not answer' : said}. ${writing ? LOOK_FIRST : PLEASE_RETRY}`
  }
  if (said.includes('stale')) {
    return 'Nothing was written: somebody changed it since you read it. Read it again, look at what changed, and then decide whether to repeat the call.'
  }
  return said === '' ? `CoForms refused the call (${status}).` : `CoForms refused it: ${said}.`
}

/** A reason of the engine without its prefixes, requirement numbers and internal ids. */
export function plain(text: string): string {
  return text
    .replace(/ ?\((?:ADR \d+|[A-Z]{1,2}-?\d+)(?:, (?:ADR \d+|[A-Z]{1,2}-?\d+))*\)/g, '')
    .replace(/^(?:instance|intent|flow definition|comment|cases): /, '')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, 'another person')
    .replace(/\.$/, '')
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
