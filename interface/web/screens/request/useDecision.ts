// What the person who must act has in hand: the values of the step, the
// comment, and the intents that a decision becomes (AS-2, AS-7, WF-2, WF-3).
// The read says who may act and with which outcomes; the engine decides.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { type FormField, formModel, type JsonValue } from '../../../app/form.js'
import { groupOf } from '../../../app/format.js'
import { needsComment } from '../../../app/submission/outcomes.js'
import type { InstanceView } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import type { Problem } from '../../lib/errors.js'
import { type Act, INTENT, type Intent } from '../../lib/intents.js'
import { useSession } from '../../lib/session.js'
import { refuses, returns } from '../../lib/words.js'

export interface Decision {
  /** The reader may answer the open step now, held or free. */
  readonly acts: boolean
  readonly outcomes: readonly string[]
  readonly mayReturn: boolean
  /** The steps that somebody finished, so the request can go back to one of them. */
  readonly returnSteps: readonly string[]
  /** The reader may take the task and decide later. */
  readonly mayClaim: boolean
  readonly holds: boolean
  /** The fields that the step lets the reader change. */
  readonly fields: readonly FormField[]
  readonly values: Readonly<Record<string, JsonValue | undefined>>
  readonly set: (key: string, value: JsonValue | undefined) => void
  /** The required fields without an answer. The engine checks them again (A9). */
  readonly open: readonly FormField[]
  /** What stands at those fields once the reader tried to go on. */
  readonly missing: Readonly<Record<string, string>>
  /** Say which answers an outcome needs. True when the reader must answer first. */
  readonly stops: (outcome: string) => boolean
  readonly comment: string
  readonly setComment: (text: string) => void
  /** Something is typed that no server has yet. */
  readonly unsent: boolean
  readonly needsComment: (outcome: string) => boolean
  readonly decide: (outcome: string, comment?: string) => Promise<Problem | undefined>
  readonly returnTo: (step: string, comment: string) => Promise<Problem | undefined>
  readonly claim: () => Promise<Problem | undefined>
}

const blank = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0)

/** What the reader must do at a field that has no answer. */
function wantedOf(field: FormField): string {
  if (field.control === 'signature') return 'Sign to go on'
  if (['select', 'multi-select', 'radio', 'yes-no', 'user', 'date', 'file'].includes(field.control))
    return 'Choose an answer'
  if (field.control === 'checkbox') return 'Confirm this'
  return 'Write an answer'
}

export function useDecision(
  view: InstanceView,
  row: RequestRow | undefined,
  act: Act['act']
): Decision {
  const { me } = useSession()
  const step = view.status.currentStep ?? ''
  const tracker = view.tracker.find((entry) => entry.key === step)
  const group = groupOf(tracker)
  const holds = view.status.holder === me.id
  const free = view.status.holder === undefined && group === undefined && step !== ''
  // The list names the people who may take the step; where it names everybody
  // and the reader is not among them, an offer would only be refused.
  const complete =
    row !== undefined && row.assignees.length >= row.assigneeCount && row.assigneeCount > 0
  const named = row?.assignees.some((person) => person.id === me.id) === true
  const draft = view.status.state === 'draft'
  const direct = free && named && view.allowedOutcomes.length > 0
  const acts = !draft && step !== '' && (view.canDecide || holds || direct)

  const model = useMemo(
    () => formModel(undefined, step, view.values as Readonly<Record<string, JsonValue>>, view),
    [view, step]
  )
  const fields = acts ? model.fields.filter((field) => field.editable) : []

  // What the person typed outlives a new read of the same step (A4).
  const [typed, setTyped] = useState<Readonly<Record<string, JsonValue | undefined>>>({})
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another step is other work
  useEffect(() => {
    setTyped({})
    setComment('')
    setTried(false)
  }, [step, view.instanceId])
  const values: Record<string, JsonValue | undefined> = {}
  for (const field of fields) {
    values[field.key] = Object.hasOwn(typed, field.key) ? typed[field.key] : field.value
  }
  const set = useCallback(
    (key: string, value: JsonValue | undefined) => setTyped((held) => ({ ...held, [key]: value })),
    []
  )

  const open = fields.filter((field) => field.required && blank(values[field.key]))
  const missing = tried
    ? Object.fromEntries(open.map((field) => [field.key, wantedOf(field)] as const))
    : {}
  // An outcome that ends the request or returns it asks for its reason and nothing else.
  const stops = (outcome: string): boolean => {
    const ends = view.transitions?.[outcome]?.end !== undefined || refuses(outcome)
    if (ends || open.length === 0) return false
    setTried(true)
    return true
  }
  const returnSteps = view.previousSteps.filter(
    (key) => view.tracker.find((entry) => entry.key === key)?.state !== 'skipped'
  )

  const claiming = (): readonly Intent[] =>
    holds || view.canDecide
      ? []
      : [{ type: INTENT.claimed, payload: { expectedVersion: view.version } }]
  const version = holds || view.canDecide ? view.version : view.version + 1

  return {
    acts,
    outcomes: view.allowedOutcomes.filter((outcome) => !returns(outcome)),
    mayReturn: acts && (holds || direct || view.canDecide) && returnSteps.length > 0,
    returnSteps,
    mayClaim: !draft && free && view.status.queue === undefined && (!complete || named),
    holds,
    fields,
    values,
    set,
    open,
    missing,
    stops,
    comment,
    setComment,
    unsent: Object.keys(typed).length > 0 || comment.trim() !== '',
    needsComment: (outcome) => needsComment(view, outcome),
    decide: (outcome, words = comment) => {
      const said = words.trim() === '' ? {} : { comment: words.trim() }
      if (view.canDecide) {
        return act({ type: INTENT.decided, payload: { version: view.version, outcome, ...said } })
      }
      const sent = Object.fromEntries(
        fields.flatMap((field) => {
          const value = values[field.key]
          // A signature that the engine holds is no value of the form (FM-8).
          const kept = field.control === 'signature' && !Object.hasOwn(typed, field.key)
          return value === undefined || kept || field.control === 'static'
            ? []
            : [[field.key, value]]
        })
      )
      return act(...claiming(), {
        type: INTENT.completed,
        payload: { version, outcome, values: sent, ...said },
      })
    },
    returnTo: (to, words) =>
      act(...claiming(), { type: INTENT.sentBack, payload: { to, comment: words, version } }),
    claim: () => act({ type: INTENT.claimed, payload: { expectedVersion: view.version } }),
  }
}
