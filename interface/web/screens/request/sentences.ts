// An event of a request as the rest of a sentence that begins with a person:
// "approved this (Manager approval)", "claimed Manager approval". A step is what is
// done, so it is never the thing approved or a place. Pure.

import { timelineLabel } from '../../../app/format.js'
import { forWhom } from '../../lib/away.js'
import { humanize, outcomePast, returns } from '../../lib/words.js'

const WORDS: Readonly<Record<string, string>> = {
  'instance.started@1': 'started a draft',
  'draft.edited@1': 'edited the draft',
  'instance.submitted@1': 'submitted the request',
  'step.claimed@1': 'claimed',
  'step.completed@1': 'completed',
  'step.decided@1': 'answered',
  'step.sent-back@1': 'returned the request for changes',
  'step.skipped@1': 'skipped',
  'step.taken-over@1': 'took over',
  'task.released@1': 'released',
  'task.reassigned@1': 'reassigned',
  'timer.fired@1': 'sent a reminder for',
  'comment.corrected@1': 'corrected a comment',
  'instance.withdrawn@1': 'withdrew the request',
  'instance.cancelled@1': 'cancelled the request',
  'instance.undone@1': 'reopened the request',
  'event.undone@1': 'undid an action',
  'comment.added@1': 'commented',
  'task.prepared@1': 'prepared a decision',
  'task.prepared-dismissed@1': 'set aside a prepared decision',
}

/** An event as the rest of a sentence that begins with a person. */
export function eventWords(
  entry: {
    readonly type: string
    readonly step?: string | undefined
    readonly outcome?: string | undefined
    readonly outcomeLabel?: string | undefined
    /** The name of the person in whose place it was done (AS-8). */
    readonly forWhom?: string | undefined
    readonly partLabel?: string | undefined
  },
  first: string | undefined,
  nameOf: (step: string) => string = humanize
): string {
  const named = entry.step === undefined ? '' : nameOf(entry.step)
  // On a step with parts the act is about one of them (WF-6): "Reviews: Finance".
  const step = entry.partLabel === undefined ? named : `${named}: ${entry.partLabel}`
  const place = forWhom(entry.forWhom)
  const about = `${place}${step === '' ? '' : ` (${step})`}`
  if (entry.type === 'instance.submitted@1' || entry.type.startsWith('comment.')) {
    return WORDS[entry.type] ?? ''
  }
  // A proposal is no decision, so it never reads like one (AG-4, I16).
  if (entry.type.startsWith('task.prepared')) return `${WORDS[entry.type] ?? ''}${about}`
  if (entry.outcome !== undefined && entry.outcome !== 'submit') {
    const past = outcomePast(entry.outcome, entry.outcomeLabel)
    if (returns(entry.outcome)) return `returned the request for changes${about}`
    if (past.startsWith('Chose')) return `${past.replace('Chose', 'chose')}${about}`
    // "approved this (Manager approval)", "approved this with conditions (Manager approval)"
    const [act = '', ...how] = past.split(' ')
    return `${[act.toLowerCase(), 'this', ...how].join(' ')}${about}`
  }
  if (entry.type === 'step.completed@1' && entry.step === first) return 'submitted the request'
  const words = WORDS[entry.type] ?? timelineLabel(entry.type)
  if (entry.type === 'step.sent-back@1' || entry.type === 'event.undone@1')
    return `${words}${about}`
  return `${step === '' ? words : `${words} ${step}`}${place}`
}

/** The person that Enter would name in a comment, for who does not see the list. */
export function mentionNews(
  people: readonly { readonly displayName: string }[],
  at: number
): string {
  const person = people[at]
  return person === undefined
    ? ''
    : `${person.displayName}, ${at + 1} of ${people.length}. Press Enter to name them.`
}
