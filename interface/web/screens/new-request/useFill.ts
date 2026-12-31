// What the form, its review and its header share: the session of the draft, the
// form after its rules, and the acts on it.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { appendOperation, type InstanceView, readInstance } from '../../../client/client.js'
import type { OpenForm } from '../../data/drafts.js'
import { to } from '../../lib/addresses.js'
import { type Problem, problemOf } from '../../lib/errors.js'
import { changedRequest, INTENT } from '../../lib/intents.js'
import { useLive } from '../../lib/live.js'
import { invalidate } from '../../lib/query.js'
import { navigate } from '../../lib/router.js'
import { useSession } from '../../lib/session.js'
import { operationId, operationTime } from '../../lib/sources.js'
import {
  checkField,
  checkForm,
  defaultsOf,
  type FormState,
  formState,
  type SectionState,
} from '../../ui/form/index.js'
import type { Values } from '../../ui/form/model.js'
import { onLeaving } from './leaving.js'
import { type DraftSession, HANDLERS, type Snapshot, sessionOf, uploadProblems } from './session.js'

export interface Fill {
  readonly session: DraftSession
  readonly now: Snapshot
  readonly form: OpenForm
  readonly title: string
  readonly state: FormState
  /** The questions of the form without its signatures, when a review comes after it. */
  readonly asks: FormState
  /** A long form is reviewed before it goes out; a short one goes at once. */
  readonly reviewed: boolean
  readonly returned: boolean
  readonly leave: (key: string) => void
  /** Check all of it. Answers whether it may go on. */
  readonly check: () => boolean
}

export function useFill(props: {
  readonly instanceId: string
  readonly form: OpenForm
  readonly title: string
  readonly returned: boolean
}): Fill {
  const { form, instanceId } = props
  const { me, sync } = useSession()
  const session = useMemo(
    () =>
      sessionOf({
        instanceId,
        slug: form.slug,
        stepKey: form.stepKey,
        definition: form.definition,
        actor: me.id,
        outlet: sync,
      }),
    [instanceId, form, me.id, sync]
  )
  const now = useSyncExternalStore(session.subscribe, session.snapshot)
  useEffect(() => sync.handle(HANDLERS), [sync])

  const state = useMemo(
    () =>
      formState(form.definition, form.stepKey, now.values, { me: me.id, options: form.options }),
    [form, now.values, me.id]
  )
  const questions = state.fields.filter((field) => field.control !== 'static').length
  const reviewed = props.returned || state.sections.length > 1 || questions > 5
  const asks = useMemo(() => (reviewed ? withoutSignatures(state) : state), [reviewed, state])

  // A page that closes first puts the last keys on this device.
  useEffect(() => {
    const closing = (event: BeforeUnloadEvent): void => {
      if (!session.loose) return
      void session.settle()
      event.preventDefault()
    }
    window.addEventListener('beforeunload', closing)
    const stop = onLeaving(() => void session.settle())
    return () => {
      stop()
      window.removeEventListener('beforeunload', closing)
      void session.settle()
    }
  }, [session])

  const leave = useCallback(
    (key: string) => {
      const field = state.fields.find((entry) => entry.key === key)
      if (field === undefined || !field.editable) return
      // Only what is wrong with an answer: a missing one is no mistake before the review.
      const wrong = checkField(field, session.snapshot().values[key])
      if (wrong !== undefined || session.snapshot().errors[key] !== undefined) {
        const missing = state.missing.includes(key) ? session.snapshot().errors[key] : undefined
        session.mark(key, wrong ?? missing)
      }
    },
    [state, session]
  )
  const check = useCallback((): boolean => {
    const { values, uploads } = session.snapshot()
    const found = {
      ...checkForm(asks, values),
      ...uploadProblems(
        uploads,
        asks.fields.filter((field) => field.editable).map((field) => field.key)
      ),
    }
    session.markAll(found)
    return Object.keys(found).length === 0
  }, [asks, session])

  return {
    session,
    now,
    form,
    title: props.title,
    state,
    asks,
    reviewed,
    returned: props.returned,
    leave,
    check,
  }
}

/** A section that asks for nothing but a signature stands in the review with all its words. */
export const isSigning = (section: SectionState): boolean =>
  section.fields.some((field) => field.control === 'signature') &&
  section.fields.every((field) => field.control === 'signature' || field.control === 'static')

function withoutSignatures(state: FormState): FormState {
  const plain = (key: string): boolean =>
    state.fields.find((field) => field.key === key)?.control !== 'signature'
  const sections = state.sections
    .filter((section) => !isSigning(section))
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) => field.control !== 'signature'),
      missing: section.missing.filter(plain),
    }))
    .filter((section) => section.fields.length > 0)
  return {
    ...state,
    sections,
    fields: sections.flatMap((section) => section.fields),
    missing: state.missing.filter(plain),
  }
}

/** What a new request never takes from an earlier one: a file belongs to its request, a signature to its answers. */
const STAYS = ['file', 'signature', 'static']

/** The answers of an earlier request that this form asks again, for whoever starts from it. */
export function answersAgain(form: OpenForm, earlier: Values): Values {
  const asked = formState(form.definition, form.stepKey, earlier).fields.filter(
    (field) => field.editable && !STAYS.includes(field.control)
  )
  return Object.fromEntries(
    asked.flatMap(({ key }) => (earlier[key] === undefined ? [] : [[key, earlier[key]]]))
  )
}

/** The first answers of a new form: its defaults and those of a connector. */
export const firstAnswers = (form: OpenForm) =>
  defaultsOf(form.definition, form.stepKey, form.defaults)

/** Follow the draft on the server: another tab or device may change it. */
export function useFollow(session: DraftSession, started: boolean): void {
  useLive(started ? { instance: session.instanceId } : undefined, () => {
    void readInstance(session.instanceId)
      .then((view) => session.reconcile(view))
      .catch(() => undefined)
  })
}

export interface Submitting {
  readonly submit: () => Promise<void>
  readonly running: boolean
  /** Why the server refused it, when no field says so. */
  readonly problem: Problem | undefined
}

export function useSubmit(fill: Fill, done: () => void): Submitting {
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState<Problem | undefined>(undefined)
  const { session } = fill
  const latest = useRef(done)
  latest.current = done
  useEffect(() => {
    session.onSubmitted = () => {
      changedRequest()
      invalidate('drafts')
      latest.current()
    }
    // One that waited in the queue may go out before the page is there.
    if (session.submitted) session.onSubmitted()
  }, [session])
  const submit = async (): Promise<void> => {
    if (running) return
    setRunning(true)
    setProblem(undefined)
    const answer = await session.submit()
    setRunning(false)
    if (answer !== undefined && answer !== 'queued') setProblem(answer)
  }
  return { submit, running, problem }
}

/** Take a draft away. The server keeps that it was there; nobody else ever saw it. */
export async function discardDraft(
  draft: { readonly id: string; readonly version: number; readonly reason: string },
  actor: string
): Promise<Problem | undefined> {
  try {
    await appendOperation({
      id: operationId(),
      type: INTENT.withdrawn,
      at: operationTime(),
      actor,
      payload: { instanceId: draft.id, version: draft.version, reason: draft.reason },
    })
  } catch (error: unknown) {
    return problemOf(error)
  }
  changedRequest()
  invalidate('drafts')
  return undefined
}

/** Leave the form for a list that shows it. What the server refused keeps the page open. */
export async function closeTo(session: DraftSession): Promise<void> {
  const refused = session.snapshot().save.kind === 'failed'
  const saved = session.settle().then(() => {
    changedRequest()
    invalidate('drafts')
  })
  if (refused) {
    await saved
    if (session.snapshot().save.kind === 'failed') return
  }
  navigate(to.drafts())
}

/** The rebind the read carries (RT-6, S04), narrowed from the generated type. */
export function reboundOf(view: InstanceView | undefined):
  | {
      readonly misfits: readonly { readonly key: string; readonly reason: string }[]
      readonly newRequired: readonly string[]
    }
  | undefined {
  const value = view?.rebound
  if (value === undefined || view?.status.state !== 'draft') return undefined
  const misfits = Array.isArray(value.misfits) ? value.misfits : []
  return {
    misfits: misfits.filter(
      (entry): entry is { key: string; reason: string } =>
        typeof (entry as { key?: unknown } | null)?.key === 'string' &&
        typeof (entry as { reason?: unknown }).reason === 'string'
    ),
    newRequired: (Array.isArray(value.newRequired) ? value.newRequired : []).filter(
      (key): key is string => typeof key === 'string'
    ),
  }
}
