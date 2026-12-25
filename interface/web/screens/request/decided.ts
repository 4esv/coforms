// What a decision did, in words, from the request before and after it (S16), and
// what somebody else's decision did to a turn of the reader (A4, AS-7). Pure: the
// caller read the request again and names people.

import { groupOf } from '../../../app/format.js'
import { type InstanceView, listInstances, type TimelineEntry } from '../../../client/client.js'
import { forWhom } from '../../lib/away.js'
import { list } from '../../lib/conditions.js'
import type { Problem } from '../../lib/errors.js'
import { approvedWords, type MyPart, partName, partNames, partsSentence } from '../../lib/parts.js'
import { dueInSentence, outcomePast, returns } from '../../lib/words.js'
import { actsOf } from './acts.js'
import { stepName } from './names.js'

/** A decision of the reader that stands. */
export interface Decided {
  readonly instanceId: string
  readonly number: string
  readonly subject: string
  readonly outcome: string
  /** For the page of the request: "You approved this". */
  readonly title: string
  /** For a list: "Approved". */
  readonly past: string
  /** Where the request is now. Absent when the reader may not read it any more. */
  readonly detail: string | undefined
  /** Take it back. Absent when the server offers no undo. */
  readonly undo: (() => Promise<Problem | undefined>) | undefined
}

const pastOf = (view: InstanceView, outcome: string): string =>
  outcomePast(outcome, view.outcomeLabels?.[outcome])

/** An outcome that a person chose, after their name: "approved this with conditions", "chose “Needs quote”". */
export function didThis(past: string): string {
  if (past.startsWith('Chose')) return past.replace('Chose', 'chose')
  const [act = '', ...how] = past.split(' ')
  return [act.toLowerCase(), 'this', ...how].join(' ')
}

/**
 * What the reader decided: "You approved this", "You approved this for Finance"
 * (WF-6), "You approved this for Ruth Okafor (Finance)" (AS-8).
 */
export const titleOf = (
  before: InstanceView,
  outcome: string,
  nameOf: (id: string) => string,
  part?: Pick<MyPart, 'key' | 'label' | 'standsFor'>
): string => {
  const person = part === undefined ? before.standsFor : part.standsFor
  const inPlace = forWhom(person === undefined ? undefined : nameOf(person))
  const about =
    part === undefined
      ? ''
      : person === undefined
        ? ` for ${partName(part)}`
        : ` (${partName(part)})`
  return `You ${didThis(pastOf(before, outcome))}${inPlace}${about}`
}
export const shortOf = (before: InstanceView, outcome: string): string => pastOf(before, outcome)

/** Who can act on the open step now, when the list says so. */
export interface Turn {
  readonly names: readonly string[]
  readonly more: number
}

/** Who can act on the open step now, from the list. */
export async function readTurn(instanceId: string): Promise<Turn | undefined> {
  const none = undefined
  const found = await listInstances(none, none, none, none, none, instanceId, none, 2).catch(
    () => undefined
  )
  const row = found?.items.find((one) => one.id === instanceId)
  return row === undefined
    ? undefined
    : {
        names: row.assignees.map((one) => one.displayName),
        more: Math.max(0, row.assigneeCount - row.assignees.length),
      }
}

/** Where the request went. */
export function detailOf(
  after: InstanceView,
  nameOf: (id: string) => string,
  turn: Turn | undefined,
  now: number
): string | undefined {
  if (after.ended !== undefined) return 'This ended the request.'
  const { status } = after
  if (status.state === 'done') return 'The request is completed.'
  if (status.currentStep === undefined) return undefined
  const step = after.tracker.find((entry) => entry.key === status.currentStep)
  const group = groupOf(step)
  const due = step?.dueAt === undefined ? '' : `, ${dueInSentence(step.dueAt, now)}`
  if (step?.parts !== undefined) {
    const short = step.parts.filter((part) => part.unroutable === true)
    const nobody = short.length === 0 ? '' : ` Too few people are assigned to ${partNames(short)}.`
    return `${partsSentence(step.parts)}${nobody}${step.dueAt === undefined ? '' : ` It is ${dueInSentence(step.dueAt, now)}.`}`
  }
  if (group !== undefined) {
    const said = approvedWords(step)
    return group.pending.length === 0 || group.pending.length > 3
      ? `${said}${due}.`
      : `${said}, waiting on ${list(group.pending.map(nameOf))}${due}.`
  }
  if (status.state === 'draft') return `Now with ${nameOf(status.holder ?? '')} to change.`
  if (status.queue !== undefined) return 'Nobody is assigned to the next step.'
  const names = status.holder === undefined ? (turn?.names ?? []) : [nameOf(status.holder)]
  const more = status.holder === undefined ? (turn?.more ?? 0) : 0
  if (names.length === 0) return `Next: ${stepName(after, status.currentStep)}${due}.`
  const others = names.length - 1 + more
  const who =
    others === 0 ? names[0] : `${names[0]} or ${others} ${others === 1 ? 'other' : 'others'}`
  return `Now with ${who}${due}.`
}

/** What an undo took back: a decision of the reader, or another act, or that of somebody else (S16). */
export function undoneTitle(
  entry: Pick<TimelineEntry, 'type' | 'actor'> | undefined,
  me: string
): string {
  if (entry === undefined) return 'Your decision was undone'
  const decision = /^step\.(completed|decided|sent-back)@/.test(entry.type)
  return `${entry.actor === me ? 'Your' : 'The'} ${decision ? 'decision' : 'last action'} was undone`
}

const BACK = 'step.sent-back@1'

/** What the reader himself did on a step, from the request as it is now: the act stands. */
export function standsFrom(
  after: InstanceView,
  timeline: readonly TimelineEntry[],
  me: string,
  step: string,
  since: number,
  /** The part that the decision was for (WF-6). The reader may have decided on another one before. */
  part?: string
): boolean {
  const own = after.tracker.find((entry) => entry.key === step)?.decisions
  if (own?.some((one) => one.actor === me && one.part === part) === true) return true
  return timeline.some(
    (entry) =>
      entry.seq > since &&
      entry.actor === me &&
      entry.undone !== true &&
      entry.part === part &&
      (entry.type === BACK ||
        (entry.step === step && entry.type.startsWith('step.completed')) ||
        (entry.step === step && entry.type.startsWith('step.decided')))
  )
}

/**
 * Who ended a step that was the reader's turn, and what became of what the
 * reader wanted: "Ann Lee and Bo Marsh approved this. Your decision was not
 * needed." Undefined while the step is open, and when the reader ended it.
 */
export function overtakenWords(props: {
  readonly view: InstanceView
  readonly timeline: readonly TimelineEntry[] | undefined
  readonly step: string
  readonly me: string
  readonly nameOf: (id: string) => string
  /** The reader pressed a button for it, and the server had the other decision already. */
  readonly tried: boolean
  /** The parts of the step that waited for the reader (WF-6). */
  readonly parts?: readonly string[] | undefined
}): { readonly who: string; readonly mine: string } | undefined {
  const { view, timeline = [], step, me, nameOf } = props
  const tracked = view.tracker.find((entry) => entry.key === step)
  const open = view.status.currentStep === step && view.status.state !== 'done'
  const mine = props.tried
    ? 'Your decision came after that, so it was not needed and does not count.'
    : 'Your decision is not needed any more.'
  const inPlace = (person: string | undefined): string =>
    forWhom(person === undefined ? undefined : person === me ? 'you' : nameOf(person))
  // A part needs one of several people, so another one can end the reader's turn
  // while the step goes on (WF-6).
  const over = (tracked?.parts ?? []).filter(
    (part) => part.state === 'approved' && props.parts?.includes(part.key) === true
  )
  if (over.length > 0) {
    const by = (tracked?.decisions ?? []).filter((one) => over.some(({ key }) => key === one.part))
    if (by.length === 0 || by.some((one) => one.actor === me)) return undefined
    // "Ann Lee approved this for Legal", "Ann Lee approved this for you (Legal)".
    const names = list([...new Set(by.map((one) => nameOf(one.actor)))])
    const [first] = by
    const forOne = by.length === 1 ? inPlace(first?.standsFor) : ''
    const about = forOne === '' ? ` for ${partNames(over)}` : `${forOne} (${partNames(over)})`
    return { who: `${names} approved this${about}.`, mine }
  }
  if (open) return undefined
  const group = tracked?.parts === undefined ? groupOf(tracked) : undefined
  if (group !== undefined && group.decisions.length > 0) {
    if (group.decisions.some((one) => one.actor === me)) return undefined
    const said = new Map<string, string[]>()
    for (const one of group.decisions) {
      const did = didThis(pastOf(view, one.outcome))
      said.set(did, [...(said.get(did) ?? []), `${nameOf(one.actor)}${inPlace(one.standsFor)}`])
    }
    return { who: `${[...said].map(([did, names]) => `${list(names)} ${did}`).join(', ')}.`, mine }
  }
  const act = actsOf(timeline).get(step)
  const back = timeline.findLast((entry) => entry.type === BACK && entry.undone !== true)
  const last = act === undefined || (back !== undefined && back.seq > act.seq) ? back : act
  if (last?.actor === undefined || last.actor === me) return undefined
  const outcome = last.outcome ?? (last.type === BACK ? 'send_back' : 'complete')
  const did = returns(outcome)
    ? 'returned this for changes'
    : didThis(outcomePast(outcome, last.outcomeLabel))
  return { who: `${nameOf(last.actor)} ${did}${inPlace(last.standsFor)}.`, mine }
}
