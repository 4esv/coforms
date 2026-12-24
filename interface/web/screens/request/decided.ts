// What a decision did, in words, from the request before and after it (S16).
// Pure: the caller read the request again and names people.

import { groupOf } from '../../../app/format.js'
import type { InstanceView } from '../../../client/client.js'
import type { Problem } from '../../lib/errors.js'
import { outcomePast, refuses, returns } from '../../lib/words.js'
import { stepName } from './names.js'

/** A decision of the reader that stands. */
export interface Decided {
  readonly instanceId: string
  readonly number: string
  readonly subject: string
  readonly outcome: string
  /** "Position control: approved" */
  readonly title: string
  /** Where the request is now. Absent when the reader may not read it any more. */
  readonly detail: string | undefined
  /** Take it back. Absent when the server offers no undo. */
  readonly undo: (() => Promise<Problem | undefined>) | undefined
}

/** What the reader decided. */
export function titleOf(before: InstanceView, outcome: string, to?: string): string {
  const step = stepName(before, before.status.currentStep ?? 'request')
  if (returns(outcome)) {
    return `${before.number}: returned for changes${to === undefined ? '' : ` to ${stepName(before, to)}`}`
  }
  if (refuses(outcome)) return `${before.number}: ${outcomePast(outcome).toLowerCase()}`
  const past = outcomePast(outcome, before.outcomeLabels?.[outcome])
  return `${step}: ${past.startsWith('Chose') ? past.replace('Chose', 'chose') : past.toLowerCase()}`
}

/** Where the request went. */
export function detailOf(after: InstanceView, nameOf: (id: string) => string): string | undefined {
  if (after.ended !== undefined) return 'This ended the request.'
  const { status } = after
  if (status.state === 'done') return 'The request is completed.'
  if (status.currentStep === undefined) return undefined
  const step = after.tracker.find((entry) => entry.key === status.currentStep)
  const name = stepName(after, status.currentStep)
  const group = groupOf(step)
  if (group !== undefined) {
    const waits =
      group.pending.length === 0 || group.pending.length > 3
        ? ''
        : `, waiting for ${group.pending.map(nameOf).join(', ')}`
    return `${name}: ${group.approvals} of ${group.required} approvals${waits}.`
  }
  if (status.state === 'draft') return `${nameOf(status.holder ?? '')} can change it now.`
  if (status.queue !== undefined) return `Next step: ${name}. It has no assignee yet.`
  return `Next step: ${name}${status.holder === undefined ? '' : `, assigned to ${nameOf(status.holder)}`}.`
}
