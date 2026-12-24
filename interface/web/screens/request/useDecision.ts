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
import { returns } from '../../lib/words.js'

export interface Decision {
  /** The reader may answer the open step now, held or free. */
  readonly acts: boolean
  readonly outcomes: readonly string[]
  readonly mayReturn: boolean
  /** The reader may take the task and decide later. */
  readonly mayClaim: boolean
  readonly holds: boolean
  /** The fields that the step lets the reader change. */
  readonly fields: readonly FormField[]
  readonly values: Readonly<Record<string, JsonValue | undefined>>
  readonly set: (key: string, value: JsonValue | undefined) => void
  readonly comment: string
  readonly setComment: (text: string) => void
  /** Something is typed that no server has yet. */
  readonly unsent: boolean
  readonly needsComment: (outcome: string) => boolean
  readonly decide: (outcome: string, comment?: string) => Promise<Problem | undefined>
  readonly returnTo: (step: string, comment: string) => Promise<Problem | undefined>
  readonly claim: () => Promise<Problem | undefined>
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: another step is other work
  useEffect(() => {
    setTyped({})
    setComment('')
  }, [step, view.instanceId])
  const values: Record<string, JsonValue | undefined> = {}
  for (const field of fields) {
    values[field.key] = Object.hasOwn(typed, field.key) ? typed[field.key] : field.value
  }
  const set = useCallback(
    (key: string, value: JsonValue | undefined) => setTyped((held) => ({ ...held, [key]: value })),
    []
  )

  const claiming = (): readonly Intent[] =>
    holds || view.canDecide
      ? []
      : [{ type: INTENT.claimed, payload: { expectedVersion: view.version } }]
  const version = holds || view.canDecide ? view.version : view.version + 1

  return {
    acts,
    outcomes: view.allowedOutcomes.filter((outcome) => !returns(outcome)),
    mayReturn: acts && (holds || direct || view.canDecide) && view.previousSteps.length > 0,
    mayClaim: !draft && free && (!complete || named),
    holds,
    fields,
    values,
    set,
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
