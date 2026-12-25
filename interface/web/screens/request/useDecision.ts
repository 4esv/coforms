// What the person who must act has in hand: the values of the step, the
// comment, and the intents that a decision becomes (AS-2, AS-7, WF-2, WF-3).
// The read says who may act and with which outcomes; the engine decides.

import { useCallback, useMemo, useState } from 'react'
import { type FormField, formModel, type JsonValue } from '../../../app/form.js'
import { groupOf } from '../../../app/format.js'
import { needsComment } from '../../../app/submission/outcomes.js'
import type { InstanceView, PreparedDecision } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import { isMine } from '../../lib/away.js'
import type { Problem } from '../../lib/errors.js'
import { type Act, INTENT, type Intent } from '../../lib/intents.js'
import { type MyPart, partsOf } from '../../lib/parts.js'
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
  /** The parts of the step that wait for the reader (WF-6); none on a step without parts. */
  readonly parts: readonly MyPart[]
  /** The part that the decision is for: the only one, or the one that the reader chose. */
  readonly part: MyPart | undefined
  readonly choosePart: (key: string) => void
  /** The reader is in more than one part and must say which one first. */
  readonly needsPart: boolean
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
  /** Words that the reader wrote for a decision that is not theirs to make any more. */
  readonly leftover: string
  /** Post those words to the people who decide on the request. */
  readonly postLeftover: () => Promise<Problem | undefined>
  readonly dropLeftover: () => void
  /** Something is typed that no server has yet. */
  readonly unsent: boolean
  readonly needsComment: (outcome: string) => boolean
  /** What agents prepared for this decision, the newest first (AG-4): for the chosen part of the step, when it has parts (WF-6). */
  readonly prepared: readonly PreparedDecision[]
  /** The agent that prepared something for the reader on a part of the step. */
  readonly preparedOn: (part: string) => string | undefined
  /** The prepared decision whose words and answers the reader took over. */
  readonly used: string | undefined
  /** Fill in what was prepared. The reader still chooses the outcome (I16). */
  readonly use: (prepared: PreparedDecision) => void
  readonly setAside: (id: string) => Promise<Problem | undefined>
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
  // A task of a person who is away is the reader's while they stand in (AS-8).
  const holds = isMine(view, view.status.holder, me.id)
  const free = view.status.holder === undefined && group === undefined && step !== ''
  // The list names the people who may take the step; where it names everybody
  // and the reader is not among them, an offer would only be refused.
  // Before that list is read, and while it still counts nobody for a step that
  // just opened again, nothing is offered.
  const known = row !== undefined && row.assigneeCount > 0
  const complete = known && row.assignees.length >= row.assigneeCount
  const named = row?.assignees.some((person) => isMine(view, person.id, me.id)) === true
  const draft = view.status.state === 'draft'
  const direct = free && named && view.allowedOutcomes.length > 0
  const acts = !draft && step !== '' && (view.canDecide || holds || direct)

  const model = useMemo(
    () => formModel(undefined, step, view.values as Readonly<Record<string, JsonValue>>, view),
    [view, step]
  )
  const fields = acts ? model.fields.filter((field) => field.editable) : []

  const parts = useMemo(() => partsOf(view), [view])
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const part = parts.length === 1 ? parts[0] : parts.find(({ key }) => key === chosen)
  const needsPart = parts.length > 1 && part === undefined
  // The intent names the part also when there is one, so a retry never decides for another (I1).
  const forPart = part === undefined ? {} : { part: part.key }

  // What the person typed outlives a new read of the same step (A4).
  const [typed, setTyped] = useState<Readonly<Record<string, JsonValue | undefined>>>({})
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [used, setUsed] = useState<string | undefined>(undefined)
  // Somebody else took the task or decided first: the words stay with the reader (A4).
  const [left, setLeft] = useState('')
  const place = `${view.instanceId} ${step}`
  const [at, setAt] = useState(place)
  if (at !== place) {
    setAt(place)
    setTyped({})
    setTried(false)
    setUsed(undefined)
    if (comment.trim() !== '') setLeft(comment)
    setComment('')
    setChosen(undefined)
  }
  /** What the decision carried is with the request now. */
  const sent = (refused: Problem | undefined): Problem | undefined => {
    if (refused === undefined) {
      setComment('')
      setLeft('')
    }
    return refused
  }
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

  const offered = acts ? (view.prepared ?? []) : []
  // What is for one part says nothing about another one (WF-6).
  const prepared = parts.length === 0 ? offered : offered.filter((one) => one.part === part?.key)
  // The record says which one the reader had in front of them, also when they decide otherwise.
  const mine = prepared.find((one) => one.forPerson === me.id)
  const seen = mine === undefined ? {} : { prepared: { id: mine.id } }

  const leftover = acts || comment.trim() === '' ? left : comment

  return {
    acts,
    outcomes: (part?.allowedOutcomes ?? view.allowedOutcomes).filter(
      (outcome) => !returns(outcome)
    ),
    mayReturn: acts && (holds || direct || view.canDecide) && returnSteps.length > 0,
    returnSteps,
    mayClaim: !draft && free && view.status.queue === undefined && known && (!complete || named),
    holds,
    parts,
    part,
    choosePart: (key) => {
      setChosen(key)
      // Words that an agent wrote for one part do not go along to another one.
      const taken = offered.find((one) => one.id === used)
      if (taken === undefined || taken.part === key) return
      setUsed(undefined)
      if (comment === taken.comment) setComment('')
    },
    needsPart,
    fields,
    values,
    set,
    open,
    missing,
    stops,
    comment,
    setComment: (text) => {
      setComment(text)
      setLeft('')
    },
    leftover,
    postLeftover: async () =>
      sent(
        await act({
          type: INTENT.commented,
          payload: { text: leftover.trim(), audience: 'deciders', mentions: [] },
        })
      ),
    dropLeftover: () => void sent(undefined),
    unsent: Object.keys(typed).length > 0 || comment.trim() !== '',
    needsComment: (outcome) => needsComment(view, outcome),
    prepared,
    preparedOn: (key) =>
      offered.find((one) => one.part === key && one.forPerson === me.id)?.agent.name,
    used,
    use: (one) => {
      const answers = Object.entries(one.values ?? {}) as [string, JsonValue][]
      const mayChange = new Set(fields.map((field) => field.key))
      setTyped((held) => ({
        ...held,
        ...Object.fromEntries(answers.filter(([key]) => mayChange.has(key))),
      }))
      // What the reader wrote already stays in front of what the agent wrote.
      const words = [comment.trim(), one.comment ?? ''].filter((part) => part !== '')
      setComment([...new Set(words)].join('\n\n'))
      setUsed(one.id)
    },
    setAside: (id) => act({ type: INTENT.setAside, payload: { prepared: id } }),
    decide: async (outcome, words = comment) => {
      const said = words.trim() === '' ? {} : { comment: words.trim() }
      if (view.canDecide) {
        return sent(
          await act({
            type: INTENT.decided,
            payload: { version: view.version, outcome, ...forPart, ...said, ...seen },
          })
        )
      }
      const answers = Object.fromEntries(
        fields.flatMap((field) => {
          const value = values[field.key]
          // A signature that the engine holds is no value of the form (FM-8).
          const kept = field.control === 'signature' && !Object.hasOwn(typed, field.key)
          return value === undefined || kept || field.control === 'static'
            ? []
            : [[field.key, value]]
        })
      )
      return sent(
        await act(...claiming(), {
          type: INTENT.completed,
          payload: { version, outcome, values: answers, ...said, ...seen },
        })
      )
    },
    returnTo: async (to, words) =>
      sent(
        await act(...claiming(), {
          type: INTENT.sentBack,
          payload: { to, comment: words, version, ...forPart, ...seen },
        })
      ),
    claim: () => act({ type: INTENT.claimed, payload: { expectedVersion: view.version } }),
  }
}
