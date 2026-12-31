// A draft while somebody fills it in. The session belongs to no component: the
// form, its review and a page that opens again all find the same one, so a move
// between them loses nothing. Every change is sealed on this device first and
// then sent (RT-3, I11, I15); without a connection it waits in the queue.

import type { JsonValue } from '../../../app/form.js'
import type { LocalStore } from '../../../app/local.js'
import {
  appendOperation,
  type InstanceView,
  type Operation,
  type RequestRefused,
} from '../../../client/client.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { INTENT } from '../../lib/intents.js'
import { answered, type Control, readByRules, type Values } from '../../ui/form/model.js'

/** After the last key, how long before a change goes out. */
export const PAUSE_MS = 800

/** Where the newest change is. The page says it in one place, in words. */
export type SaveState =
  | { readonly kind: 'none' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: number }
  /** Sealed here; it goes out when the connection returns. */
  | { readonly kind: 'device' }
  | { readonly kind: 'failed'; readonly problem: Problem }

type Unfinished = 'sending' | 'failed' | 'unreadable'

export interface Snapshot {
  readonly values: Values
  readonly save: SaveState
  /** The draft exists: here, or with the server. */
  readonly started: boolean
  /** What the engine or a check said about a field. */
  readonly errors: Readonly<Record<string, string>>
  /** The submit waits for the connection. */
  readonly submitWaits: boolean
  /** Answers that another tab or device changed, by key. */
  readonly elsewhere: Values | undefined
  /** What stands in a field and is no answer: a file on its way or lost, a date or a number that nobody can read. */
  readonly unfinished: Readonly<Record<string, Unfinished>>
  /** Why a submit that waited for the connection did not stand. */
  readonly notSubmitted: Problem | undefined
}

/** What went wrong while nobody looked, for the head of the page; `again` when a new try can help. */
export function troubleOf(
  now: Snapshot
): { readonly title: string; readonly text: string; readonly again: boolean } | undefined {
  if (now.notSubmitted !== undefined) {
    return {
      title: 'This request was not submitted',
      text: now.notSubmitted.message,
      again: false,
    }
  }
  if (now.save.kind !== 'failed') return undefined
  return {
    title: 'Your last answers are not saved',
    text: `${now.save.problem.message} They stay on this page until they are saved.`,
    again: true,
  }
}

const READ_AGAIN: Readonly<Partial<Record<Control, string>>> = {
  date: 'This is not a date. Enter one such as 24 Dec 2026, or empty the field.',
  repeating: 'A number in these rows cannot be read. Enter it again.',
}
const FILE_WAITS = {
  sending: 'Wait until the file is uploaded.',
  failed: 'This file was not uploaded. Try again or remove it.',
}

/** Why a form may not go on: what stands in one of these fields is no answer yet. */
export const unfinishedProblems = (
  unfinished: Snapshot['unfinished'],
  fields: readonly { readonly key: string; readonly control: Control }[]
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    fields.flatMap(({ key, control }) => {
      const state = unfinished[key]
      if (state === undefined) return []
      if (state !== 'unreadable') return [[key, FILE_WAITS[state]]]
      return [
        [
          key,
          READ_AGAIN[control] ??
            'This is not a number. Enter one such as 1250.50, or empty the field.',
        ],
      ]
    })
  )

/** The part of the synced store that a session uses (interface/app/sync.ts). */
export interface Outlet {
  readonly store: LocalStore | undefined
  readonly flush: () => Promise<boolean>
}

export interface SessionOptions {
  readonly instanceId: string
  readonly slug: string
  readonly stepKey: string
  readonly definition: Readonly<Record<string, unknown>>
  readonly actor: string
  readonly outlet: Outlet
  readonly send?: (operation: Operation) => Promise<unknown>
  readonly now?: () => number
  readonly ids?: () => string
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const payloadOf = (operation: {
  readonly payload?: unknown
}): { readonly instanceId?: string; readonly values?: Values } =>
  (operation.payload ?? {}) as { instanceId?: string; values?: Values }

/** A signature travels with the submit only: a draft takes none (FM-8). */
function signatureKeys(definition: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const found = new Set<string>()
  JSON.stringify(definition, (_, value: unknown) => {
    const field = value as { key?: unknown; control?: unknown } | null
    if (field?.control === 'signature' && typeof field.key === 'string') found.add(field.key)
    return value
  })
  return found
}

export class DraftSession {
  readonly instanceId: string
  readonly slug: string
  /** The version that a submit is based on (I5). */
  version = 0
  #options: SessionOptions
  #snapshot: Snapshot = {
    values: {},
    save: { kind: 'none' },
    started: false,
    errors: {},
    submitWaits: false,
    elsewhere: undefined,
    unfinished: {},
    notSubmitted: undefined,
  }
  /** What the server holds, as far as this session knows. */
  #server: Values = {}
  /** What the server has no word of: typed since the last save, or refused by it. */
  #dirty = new Set<string>()
  /** The server knows no draft of this name: the next save starts it. */
  #unborn = false
  #timer: ReturnType<typeof setTimeout> | undefined
  #chain: Promise<unknown> = Promise.resolve()
  #running = 0
  #listeners = new Set<() => void>()
  #refused = new Map<string, unknown>()
  readonly #marks: ReadonlySet<string>
  readonly #ruled: readonly string[]
  /** The submit reached the server. */
  onSubmitted: (() => void) | undefined
  /** It did so already, perhaps before a page listened. */
  submitted = false

  constructor(options: SessionOptions) {
    this.#options = options
    this.instanceId = options.instanceId
    this.slug = options.slug
    this.#marks = signatureKeys(options.definition)
    this.#ruled = readByRules(options.definition, options.stepKey)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  snapshot = (): Snapshot => this.#snapshot
  #change(next: Partial<Snapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...next }
    for (const listener of [...this.#listeners]) listener()
  }

  /** The answers that a new form holds before anybody types. They make no draft by themselves. */
  prefill(values: Values): void {
    if (this.#snapshot.started) return
    this.#change({ values: { ...values, ...this.#snapshot.values } })
  }

  /** Take up a draft that exists: what the server holds, and over it what only this device has. */
  async resume(view: InstanceView | undefined, savedAt?: number): Promise<void> {
    const { store } = this.#options.outlet
    const held = await store?.readDraft(this.instanceId)
    const server = (view?.values ?? {}) as Values
    this.version = view?.version ?? held?.version ?? 0
    this.#server = server
    const waits = held?.state === 'saved'
    const own = waits || view === undefined ? ((held?.values ?? {}) as Values) : {}
    const queued = ((await store?.pending()) ?? []).filter(
      (operation) => payloadOf(operation).instanceId === this.instanceId
    )
    if (waits) {
      // A change that left the queue without an answer to it is on this device alone.
      const inQueue = Object.assign({}, ...queued.map((entry) => payloadOf(entry).values))
      this.#dirty = new Set(
        Object.keys(own).filter((key) => !(key in inQueue) && !same(own[key], server[key]))
      )
      this.#unborn =
        view === undefined && !queued.some((operation) => operation.type === INTENT.started)
    }
    this.#change({
      started: true,
      submitWaits: queued.some((operation) => operation.type === INTENT.submitted),
      values: { ...server, ...own },
      save: waits
        ? { kind: 'device' }
        : view === undefined
          ? { kind: 'none' }
          : {
              kind: 'saved',
              at: savedAt ?? view.tracker[0]?.lastActivityAt ?? 0,
            },
    })
    if (waits) void this.#deliver().then(() => this.settle())
  }

  set(key: string, value: JsonValue | undefined): void {
    const { values, errors } = this.#snapshot
    if (same(values[key], value)) return
    const { [key]: _, ...others } = errors
    this.#change({ values: { ...values, [key]: value }, errors: others })
    // The mark of a signature stays in the page until the submit carries it.
    if (this.#marks.has(key)) return
    this.#dirty.add(key)
    if (this.#timer !== undefined) clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.settle(), PAUSE_MS)
  }

  /** Say that a field holds something unfinished. What is finished or gone leaves no error behind. */
  hold = (key: string, state: Unfinished | undefined): void => {
    const { [key]: _, ...unfinished } = this.#snapshot.unfinished
    const { [key]: __, ...errors } = this.#snapshot.errors
    this.#change({
      unfinished: state === undefined ? unfinished : { ...unfinished, [key]: state },
      errors,
    })
  }

  /** Say what is wrong with one field, or that nothing is. */
  mark(key: string, message: string | undefined): void {
    if (this.#snapshot.errors[key] === message) return
    const { [key]: _, ...others } = this.#snapshot.errors
    this.#change({ errors: message === undefined ? others : { ...others, [key]: message } })
  }
  markAll(errors: Readonly<Record<string, string>>): void {
    this.#change({ errors })
  }

  /** Whether a change is not yet on this device, so that a closing page should wait. */
  get loose(): boolean {
    return this.#dirty.size > 0 || (this.#running > 0 && this.#snapshot.save.kind === 'saving')
  }

  /** Send what waits for its pause, now. */
  settle(): Promise<void> {
    if (this.#timer !== undefined) clearTimeout(this.#timer)
    this.#timer = undefined
    return this.#next(() => this.#save(false))
  }

  /** Make the draft although nobody typed: a review and a submit need one. */
  begin(): Promise<void> {
    return this.#snapshot.started && !this.#unborn
      ? this.settle()
      : this.#next(() => this.#save(true))
  }

  /** Make sure that the server has the draft, so that a file can go to it. */
  ensure = async (): Promise<void> => {
    await this.begin()
    const { save } = this.#snapshot
    if (save.kind === 'failed') throw save.problem
    if (save.kind === 'device') throw problemOf(new TypeError('offline'))
  }

  #next(task: () => Promise<void>): Promise<void> {
    this.#running += 1
    const run = this.#chain.then(task).finally(() => {
      this.#running -= 1
    })
    this.#chain = run.catch(() => undefined)
    return run
  }

  /** The answers as an operation carries them: no signature, and null for an answer taken back. */
  #payload(keys: Iterable<string>): Record<string, JsonValue> {
    const { values } = this.#snapshot
    return Object.fromEntries(
      [...keys].filter((key) => !this.#marks.has(key)).map((key) => [key, values[key] ?? null])
    )
  }
  #operation(type: string, payload: Record<string, unknown>): Operation {
    const { now = Date.now, ids = () => crypto.randomUUID(), actor } = this.#options
    return { id: ids(), type, at: now(), actor, payload }
  }

  /** The fields that a rule reads: the engine refuses to read a draft that has no word about them. */
  #unanswered(): Record<string, null> {
    const { values } = this.#snapshot
    return Object.fromEntries(
      this.#ruled.filter((key) => !answered(values[key])).map((key) => [key, null])
    )
  }

  async #save(anyway: boolean): Promise<void> {
    const first = !this.#snapshot.started || this.#unborn
    if (this.#dirty.size === 0 && !(anyway && first)) return
    const keys = [...this.#dirty]
    this.#dirty.clear()
    this.#change({ save: { kind: 'saving' } })
    const held = Object.entries(this.#snapshot.values)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key]) => key)
    const values = first
      ? { ...this.#unanswered(), ...this.#payload(new Set([...held, ...keys])) }
      : this.#payload(keys)
    const operation = first
      ? this.#operation(INTENT.started, {
          flow: this.slug,
          instanceId: this.instanceId,
          values,
        })
      : this.#operation(INTENT.draftEdited, { instanceId: this.instanceId, values })
    await this.#options.outlet.store?.saveDraft(
      this.instanceId,
      this.#payload(Object.keys(this.#snapshot.values)),
      'saved',
      this.version
    )
    // A page that opens again without a connection finds the form of the draft here.
    await this.#options.outlet.store?.rememberDraft(this.slug, this.instanceId)
    this.#change({ started: true })
    this.#unborn = false
    const problem = await this.#post(operation)
    if (problem === undefined) {
      this.#server = { ...this.#server, ...values }
      return
    }
    if (this.#options.outlet.store === undefined) this.#takeBack(operation)
    // The draft was there already, so its answers go as a change of it.
    if (first && problem.kind === 'conflict') {
      this.#unborn = false
      await this.#save(false)
    }
  }

  /** The server did not take these answers: they go out again with the next ones. */
  #takeBack(operation: Pick<Operation, 'type'> & { readonly payload?: unknown }): void {
    if (operation.type !== INTENT.started && operation.type !== INTENT.draftEdited) return
    if (operation.type === INTENT.started) this.#unborn = true
    const { values } = this.#snapshot
    for (const key of Object.keys(payloadOf(operation).values ?? {})) {
      if (!this.#marks.has(key) && key in values) this.#dirty.add(key)
    }
  }

  /** Post one operation after those that wait. Answers what refused it; `offline` keeps it in the queue. */
  async #post(operation: Operation): Promise<Problem | undefined> {
    const { outlet, send = appendOperation, now = Date.now } = this.#options
    const { store } = outlet
    let problem: Problem | undefined
    if (store === undefined) {
      problem = await send(operation).then(
        () => undefined,
        (error: unknown) => problemOf(error)
      )
    } else {
      await store.enqueue(operation as unknown as Record<string, unknown>)
      let flushed = await outlet.flush()
      while (flushed && (await store.pending()).some((entry) => entry.id === operation.id)) {
        flushed = await outlet.flush()
      }
      // An older one of the queue may be the one that the engine refused.
      const refused = this.#refused.get(operation.id) ?? [...this.#refused.values()][0]
      this.#refused.clear()
      if (refused !== undefined) problem = problemOf(refused)
      else if (!flushed) problem = problemOf(new TypeError('offline'))
    }
    if (problem === undefined) {
      if (this.#dirty.size === 0) {
        await store?.markSynced(this.instanceId)
        this.#change({ save: { kind: 'saved', at: now() } })
      }
    } else if (problem.kind === 'offline' && store !== undefined) {
      this.#change({ save: { kind: 'device' } })
    } else if (operation.type !== INTENT.submitted) {
      this.#change({ save: { kind: 'failed', problem } })
    }
    return problem
  }

  /** The queue of an earlier visit: send it, and say when it went out. */
  async #deliver(): Promise<void> {
    if (await this.#options.outlet.flush()) await this.delivered()
  }

  /** The queue is empty: the connection came back and everything went out. */
  async delivered(): Promise<void> {
    const { now = Date.now, outlet } = this.#options
    if (this.#snapshot.submitWaits) {
      this.#change({ submitWaits: false })
      await this.#over()
      return
    }
    if (this.#snapshot.save.kind !== 'device' || this.#dirty.size > 0) return
    this.#server = { ...this.#server, ...this.#payload(Object.keys(this.#snapshot.values)) }
    await outlet.store?.markSynced(this.instanceId)
    this.#change({ save: { kind: 'saved', at: now() } })
  }

  /** The engine refused an operation of this draft. */
  refuse(operation: Readonly<Record<string, unknown>>, error: RequestRefused): void {
    this.#refused.set(String(operation.id), error)
    this.#takeBack({ type: String(operation.type), payload: operation.payload })
    // One that waited in the queue has nobody who asks for the answer.
    if (this.#running > 0) return
    this.#refused.delete(String(operation.id))
    const problem = problemOf(error)
    if (operation.type === INTENT.submitted) {
      const { now = Date.now } = this.#options
      this.#change({
        submitWaits: false,
        notSubmitted: problem,
        errors: { ...this.#snapshot.errors, ...problem.fields },
        // The answers went out before it, unless one of them was refused too.
        ...(this.#dirty.size === 0 ? { save: { kind: 'saved', at: now() } } : {}),
      })
      return
    }
    this.#change({
      submitWaits: false,
      errors: { ...this.#snapshot.errors, ...problem.fields },
      save: { kind: 'failed', problem },
    })
  }

  /**
   * Submit the draft. Answers undefined when it went out, `queued` when it
   * waits for the connection, else the reason, with the fields it names.
   */
  async submit(): Promise<Problem | 'queued' | undefined> {
    this.#change({ notSubmitted: undefined })
    await this.begin()
    // An answer that the server did not take must not stay behind unseen.
    const { save } = this.#snapshot
    if (save.kind === 'failed' && this.#dirty.size > 0) {
      this.#change({ errors: { ...this.#snapshot.errors, ...save.problem.fields } })
      return save.problem
    }
    let answer: Problem | 'queued' | undefined
    await this.#next(async () => {
      const marks = Object.fromEntries(
        [...this.#marks]
          .map((key) => [key, this.#snapshot.values[key]] as const)
          .filter(([, value]) => value !== undefined && value !== null)
      )
      const problem = await this.#post(
        this.#operation(INTENT.submitted, {
          instanceId: this.instanceId,
          version: this.version,
          values: { ...this.#unanswered(), ...marks },
        })
      )
      if (problem === undefined) {
        await this.#over()
      } else if (problem.kind === 'offline' && this.#options.outlet.store !== undefined) {
        this.#change({ submitWaits: true })
        answer = 'queued'
      } else {
        this.#change({ errors: problem.fields })
        answer = problem
      }
    })
    return answer
  }

  async #over(): Promise<void> {
    await this.#options.outlet.store?.forgetDraft(this.instanceId)
    sessions.delete(this.instanceId)
    this.submitted = true
    this.onSubmitted?.()
  }

  /** Forget the draft on this device, after it was discarded. */
  async forget(): Promise<void> {
    if (this.#timer !== undefined) clearTimeout(this.#timer)
    this.#dirty.clear()
    await this.#options.outlet.store?.forgetDraft(this.instanceId)
    sessions.delete(this.instanceId)
  }

  /** A fresh read of the draft: another tab or device may have changed it. */
  reconcile(view: InstanceView): void {
    if (this.#running > 0 || this.#dirty.size > 0) return
    if (this.#snapshot.save.kind === 'device') return
    this.version = view.version
    const values = view.values as Values
    const changed = Object.fromEntries(
      [...new Set([...Object.keys(values), ...Object.keys(this.#server)])]
        .filter((key) => !this.#marks.has(key) && !same(values[key], this.#server[key]))
        .filter((key) => !same(values[key], this.#snapshot.values[key]))
        .map((key) => [key, values[key]])
    )
    if (Object.keys(changed).length > 0) this.#change({ elsewhere: changed })
  }

  /** Take what the other tab or device wrote. */
  takeElsewhere(): void {
    const { elsewhere, values } = this.#snapshot
    if (elsewhere === undefined) return
    this.#server = { ...this.#server, ...elsewhere }
    this.#change({ values: { ...values, ...elsewhere }, elsewhere: undefined })
  }
}

const sessions = new Map<string, DraftSession>()

/** The session of a draft, or a new one. */
export function sessionOf(options: SessionOptions): DraftSession {
  const held = sessions.get(options.instanceId)
  if (held !== undefined) return held
  const made = new DraftSession(options)
  sessions.set(options.instanceId, made)
  return made
}
export const heldSession = (instanceId: string): DraftSession | undefined =>
  sessions.get(instanceId)

/** What the queue answers goes to the draft it belongs to. */
export const HANDLERS = {
  refused: (operation: Record<string, unknown>, error: RequestRefused): void => {
    const { instanceId } = (operation.payload ?? {}) as { instanceId?: string }
    sessions.get(instanceId ?? '')?.refuse(operation, error)
  },
  flushed: (): void => {
    for (const session of [...sessions.values()]) void session.delivered()
  },
}
