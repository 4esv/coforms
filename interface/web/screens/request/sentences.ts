// An event of a request as the rest of a sentence that begins with a person:
// "approved Budget check", "returned the request at Budget check". Pure.

import { timelineLabel } from '../../../app/format.js'
import { humanize, outcomePast, returns } from '../../lib/words.js'

const WORDS: Readonly<Record<string, string>> = {
  'instance.started@1': 'started a draft',
  'draft.edited@1': 'edited the draft',
  'instance.submitted@1': 'submitted the request',
  'step.claimed@1': 'claimed',
  'step.completed@1': 'completed',
  'step.decided@1': 'answered',
  'step.sent-back@1': 'returned the request at',
  'step.skipped@1': 'skipped',
  'step.taken-over@1': 'took over',
  'task.released@1': 'released',
  'task.reassigned@1': 'reassigned',
  'timer.fired@1': 'sent a reminder for',
  'comment.corrected@1': 'corrected a comment',
  'instance.withdrawn@1': 'withdrew the request',
  'instance.cancelled@1': 'cancelled the request',
  'instance.undone@1': 'reopened the request',
  'event.undone@1': 'undid an action at',
  'comment.added@1': 'commented',
}

/** An event as the rest of a sentence that begins with a person. */
export function eventWords(
  entry: {
    readonly type: string
    readonly step?: string | undefined
    readonly outcome?: string | undefined
    readonly outcomeLabel?: string | undefined
  },
  first: string | undefined,
  nameOf: (step: string) => string = humanize
): string {
  const step = entry.step === undefined ? '' : ` ${nameOf(entry.step)}`
  if (entry.type === 'instance.submitted@1' || entry.type.startsWith('comment.')) {
    return WORDS[entry.type] ?? ''
  }
  if (entry.outcome !== undefined && entry.outcome !== 'submit') {
    const past = outcomePast(entry.outcome, entry.outcomeLabel)
    if (returns(entry.outcome)) return `returned the request at${step}`
    if (past.startsWith('Chose')) return `${past.replace('Chose', 'chose')} at${step}`
    // "approved Budget check", "approved Budget check with conditions"
    const [act = '', ...how] = past.split(' ')
    return [act.toLowerCase(), step.trim(), ...how].filter(Boolean).join(' ')
  }
  if (entry.type === 'step.completed@1' && entry.step === first) return 'submitted the request'
  return `${WORDS[entry.type] ?? timelineLabel(entry.type)}${step}`
}
