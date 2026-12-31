// Issue #262, RT-3, RT-4, RT-5, I11, I15, I16, ADR 0007: the local-first side
// of the interface. Each edit is sealed and stored on the device before it is
// sent as one idempotent operation; what could not reach the server waits in
// a queue that flushes when the connection returns. Sign-out and the idle
// timeout destroy the key and the ciphertext.

import { appendOperation, type Operation, RequestRefused } from '../client/client.js'
import { clearErrors, type FormView } from './controls.js'
import type { JsonValue } from './form.js'
import { indexedDbStore, type LocalStore, openLocal, sessionSecrets } from './local.js'
import { currentUrl } from './router.js'

/** The versioned event types of a start, a submit and a draft edit (S06, ADR 0014). */
const INSTANCE_STARTED = 'instance.started@1'
const INSTANCE_SUBMITTED = 'instance.submitted@1'
const DRAFT_EDITED = 'draft.edited@1'

/** The idle timeout of ADR 0007: the local copy goes, the server copy stays (I11). */
const IDLE_MS = 30 * 60_000

/** How long after a failed send the queue tries again: a phone seldom hears that its connection returned. */
export const RETRY_MS = 15_000

/** What a page does with the outcome of a flush. */
export interface SyncHandlers {
  /** A queued operation was refused: show the reason where it belongs. */
  readonly refused: (operation: Record<string, unknown>, error: RequestRefused) => void
  /** The queue is empty after a flush that sent something (I16). */
  readonly flushed: () => void
}

export interface Sync {
  /** Undefined on a device without IndexedDB: operations then go straight out. */
  readonly store: LocalStore | undefined
  /** Send the queue until it is empty or the server is out of reach; one flush runs at a time. */
  readonly flush: () => Promise<boolean>
  /** The handlers of the page that shows; a page that sets none hears nothing. */
  readonly handle: (handlers: SyncHandlers | undefined) => void
  /** Destroy the local copy (I11). */
  readonly destroy: () => Promise<void>
}

/** What the interface keeps for a tab: the list that a request was opened from, and answers to test a form with. */
const OF_THE_TAB = /^coforms\.(trail$|test\.)/

/** Forget the reads that the service worker kept, the unsent edits of the builder and what the tab holds (I11). */
async function forgetReads(): Promise<void> {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('coforms.builder.')) localStorage.removeItem(key)
    }
    for (const key of Object.keys(sessionStorage)) {
      if (OF_THE_TAB.test(key)) sessionStorage.removeItem(key)
    }
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.startsWith('/api/')) await cache.delete(request)
      }
    }
  } catch {
    // A sandboxed frame and a plain http address have no such storage.
  }
}

/**
 * Open the store of one person, follow the connection and arm the idle
 * timeout. `ended` hears that the server knows no session any more: the queue
 * then waits on this device until the same person signs in again.
 */
export async function openSync(person: string, ended?: () => void): Promise<Sync> {
  let store: LocalStore | undefined
  try {
    store = await openLocal({ storage: indexedDbStore(), secrets: sessionSecrets(), person })
    // The first read opens the database, which a private window may refuse.
    await store.pending()
  } catch {
    store = undefined
  }
  let handlers: SyncHandlers | undefined
  let flushing: Promise<boolean> | undefined
  let signedOut = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const sendOne = async (
    operation: Record<string, unknown>
  ): Promise<'sent' | 'refused' | 'offline'> => {
    try {
      await appendOperation(operation as unknown as Operation)
      return 'sent'
    } catch (error: unknown) {
      if (error instanceof RequestRefused && error.status === 401) {
        signedOut = true
        ended?.()
        return 'offline'
      }
      // It asks to wait and refuses nothing.
      if (error instanceof RequestRefused && [429, 503].includes(error.status)) return 'offline'
      if (error instanceof RequestRefused) {
        handlers?.refused(operation, error)
        return 'refused'
      }
      return 'offline'
    }
  }
  const flush = (): Promise<boolean> => {
    if (store === undefined) return Promise.resolve(true)
    if (flushing !== undefined) return flushing
    const held = store
    if (retry !== undefined) clearTimeout(retry)
    retry = undefined
    signedOut = false
    const run = async (): Promise<boolean> => {
      let sent = 0
      for (;;) {
        const result = await held.flush(sendOne)
        sent += result.sent
        if (result.stopped) return false
        if ((await held.pending()).length === 0) {
          // Only a flush that sent something confirms anything (I16).
          if (sent > 0) handlers?.flushed()
          return true
        }
      }
    }
    flushing = run().then(async (flushed) => {
      flushing = undefined
      // An operation queued while the run was finishing goes with the next run.
      if (flushed && (await held.pending()).length > 0) return flush()
      // Nobody else sends it when it was the server that was away (RT-5).
      if (!flushed && !signedOut) retry ??= setTimeout(() => void flush(), RETRY_MS)
      return flushed
    })
    return flushing
  }
  const destroy = async (): Promise<void> => {
    if (retry !== undefined) clearTimeout(retry)
    await store?.destroy()
    await forgetReads()
  }
  window.addEventListener('online', () => void flush())
  let idle: ReturnType<typeof setTimeout> | undefined
  const arm = (): void => {
    if (idle !== undefined) clearTimeout(idle)
    idle = setTimeout(() => void destroy(), IDLE_MS)
  }
  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, arm)
  arm()
  return {
    store,
    flush,
    destroy,
    handle: (next) => {
      handlers = next
    },
  }
}

/**
 * Keep the shell and the reads a page needs, so a refresh without a
 * connection shows the local state at once (RT-4). The document says when it
 * is available offline, which the harness and a person can read.
 */
export function keepOffline(): void {
  if (!('serviceWorker' in navigator)) return
  const { serviceWorker } = navigator
  void serviceWorker
    .register('/sw.js')
    .then(() => serviceWorker.ready)
    .then((registration) => {
      const worker = registration.active
      if (worker === null) return
      const urls = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .concat(currentUrl().href)
      serviceWorker.addEventListener('message', (event) => {
        if ((event.data as { type?: unknown } | null)?.type === 'cached') {
          document.documentElement.dataset.offlineReady = 'true'
        }
      })
      worker.postMessage({ type: 'cache', urls })
    })
    .catch(() => undefined)
}

export interface LocalForm {
  /** Post one operation after the edits that still wait, in order. */
  readonly post: (operation: Operation, key?: string) => Promise<void>
  /** Submit, now or when the server is back in reach. */
  readonly submit: () => void
}

/**
 * Wire a request form to the store (RT-3, RT-5): every change is saved on the
 * device, then sent as the start of the draft or as one draft edit; a submit
 * is queued when the server is out of reach and follows when it returns.
 */
export function localFirst(options: {
  readonly sync: Sync
  readonly view: FormView
  readonly status: HTMLElement
  readonly slug: string
  readonly instanceId: string
  readonly draft: { started: boolean; version: number }
  readonly actor: string
  readonly clock: () => number
  readonly ids: () => string
  /** The submit reached the server: show the submission. */
  readonly submitted: () => void
}): LocalForm {
  const { sync, view, status, slug, instanceId, draft, actor, clock, ids } = options
  const { store } = sync
  let submitting = false
  // The first refusal of a send is the one the person reads (A4): a start the
  // server refused takes the submit queued behind it down with it, and the
  // page keeps the reason instead of a later, derived one.
  let refusal: RequestRefused | undefined
  sync.handle({
    refused: (operation, error) => {
      if (refusal === undefined) refusal = error
      view.refuse(status, error)
      if (operation.type === INSTANCE_SUBMITTED) submitting = false
    },
    flushed: () => {
      void store?.markSynced(instanceId)
      if (submitting) {
        submitting = false
        options.submitted()
      }
    },
  })
  /** Good news needs no line of its own on a phone: the fields say it too. */
  const calm = (text: string): void => {
    status.textContent = text
    status.dataset.calm = ''
  }
  /** How many operations wait for the server (A4, I15), readable on the status line. */
  const showQueued = async (): Promise<void> => {
    status.dataset.queued = String(store === undefined ? 0 : (await store.pending()).length)
  }
  const send = async (operation: Operation, key?: string): Promise<void> => {
    if (store === undefined) {
      try {
        await appendOperation(operation)
        view.mark(key, 'synced')
        calm('Synced')
        if (submitting) {
          submitting = false
          options.submitted()
        }
      } catch (error: unknown) {
        submitting = false
        view.refuse(status, error)
      }
      return
    }
    await store.enqueue(operation as unknown as Record<string, unknown>)
    await showQueued()
    refusal = undefined
    let flushed = await sync.flush()
    while (flushed && (await store.pending()).length > 0) flushed = await sync.flush()
    await showQueued()
    if (refusal !== undefined) {
      // The server refused this send: the reason stays on the status line, and
      // nothing of it is marked synced (I16).
      view.refuse(status, refusal)
      return
    }
    if (!flushed) {
      view.mark(key, 'saved')
      delete status.dataset.calm
      status.textContent = submitting
        ? 'Will submit when you are back online'
        : 'Saved on this device'
      return
    }
    // The server acknowledged this field's edit (I15, I16): only it, and only
    // now, shows Synced.
    view.mark(key, 'synced')
    calm('Synced')
  }
  const startIntent = (values: Record<string, JsonValue>): Operation => ({
    id: ids(),
    type: INSTANCE_STARTED,
    at: clock(),
    actor,
    payload: { flow: slug, instanceId, values },
  })
  // A field that did not change since its last save posts nothing again: a
  // blur after a pause, or a repeated event, is not a second edit (I1).
  const lastSaved = new Map<string, string>()
  const onEdit = async (key: string): Promise<void> => {
    const values = view.read()
    const current = JSON.stringify(values[key] ?? null)
    if (lastSaved.get(key) === current) return
    if (!draft.started) {
      for (const [each, value] of Object.entries(values)) lastSaved.set(each, JSON.stringify(value))
    }
    lastSaved.set(key, current)
    clearErrors(view.form)
    await store?.saveDraft(instanceId, values, 'saved', draft.version)
    await store?.rememberDraft(slug, instanceId)
    view.mark(key, 'saved')
    calm('Saved on this device')
    if (!draft.started) {
      draft.started = true
      await send(startIntent(values), key)
      return
    }
    const value = values[key]
    if (value === undefined) return
    // A draft edit advances no version (ADR 0014): the submit carries the
    // version the start or the last submit-side event gave.
    await send(
      {
        id: ids(),
        type: DRAFT_EDITED,
        at: clock(),
        actor,
        payload: { instanceId, values: { [key]: value } },
      },
      key
    )
  }
  // Typing, a blur, a checkbox and a file all save after one short pause, so
  // a keystroke never posts on its own and the edits keep their order.
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const schedule = (event: Event): void => {
    const target = event.target
    const key =
      target instanceof HTMLElement
        ? target.closest<HTMLElement>('[data-field-row]')?.dataset.fieldRow
        : undefined
    if (key === undefined) return
    const pending = timers.get(key)
    if (pending !== undefined) clearTimeout(pending)
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key)
        void onEdit(key)
      }, 300)
    )
  }
  view.form.addEventListener('input', schedule)
  view.form.addEventListener('change', schedule)
  /** Post the edits still waiting for their pause, in order, before a save or a submit. */
  const settleEdits = async (): Promise<void> => {
    for (const [key, timer] of [...timers]) {
      clearTimeout(timer)
      timers.delete(key)
      await onEdit(key)
    }
  }
  return {
    post: async (operation, key) => {
      await settleEdits()
      await send(operation, key)
    },
    submit: () => {
      void (async () => {
        await settleEdits()
        clearErrors(view.form)
        const values = view.read()
        if (!draft.started) {
          draft.started = true
          await store?.saveDraft(instanceId, values, 'saved', 0)
          await store?.rememberDraft(slug, instanceId)
          const start = startIntent(values)
          if (store === undefined) await appendOperation(start).catch(() => undefined)
          else await store.enqueue(start as unknown as Record<string, unknown>)
        }
        submitting = true
        await send({
          id: ids(),
          type: INSTANCE_SUBMITTED,
          at: clock(),
          actor,
          payload: { instanceId, version: draft.version, values: view.marks() },
        })
      })()
    },
  }
}
