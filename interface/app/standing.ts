// Issue #290, VT-3, S14, #269: where one submission stands, for its status
// sentence, its chip and its stamp. This one function answers all three, so a
// new end state is one more case here and nothing else. The engine's status
// decides (A9); this only phrases it, for the person who reads it.

import type { InstanceView } from '../client/client.js'
import { groupOf, humanize, nameOf, namesOr } from './format.js'
import { endingOf, resultLabel } from './submission/outcomes.js'
import type { Person, Tone } from './ui.js'

export interface Standing {
  readonly key: 'draft' | 'open' | 'late' | 'stuck' | 'done' | 'ended' | 'withdrawn' | 'cancelled'
  /** One or two words, for the chip. */
  readonly label: string
  readonly tone: Tone
  /** What a person would say about it. */
  readonly sentence: string
  /** Which step of how many, while one is open. */
  readonly place?: string
  /** The words that came with an end. */
  readonly reason?: string
  /** An end that is stamped on the set, in place of the chip. */
  readonly stamp?: string
}

/** What the reader and the list add to the read. */
export interface Reader {
  readonly actor: string
  readonly now: number
  /** Who may act on the open step, as far as the list names them (VT-7). */
  readonly assignees?: readonly Person[]
  readonly assigneeCount?: number
}

export function standingOf(view: InstanceView, reader: Reader): Standing {
  const { status, names } = view
  const total = status.totalSteps
  if (status.state === 'draft') {
    if (view.tracker.some((step) => step.state === 'sent-back')) {
      return {
        key: 'draft',
        label: 'Sent back',
        tone: 'warn',
        sentence: 'It came back to you. Change it and send it again.',
      }
    }
    return {
      key: 'draft',
      label: 'Draft',
      tone: 'plain',
      sentence: 'Draft, not submitted yet.',
    }
  }
  const ending = endingOf(view)
  if (ending !== undefined) {
    const label = resultLabel(ending.result)
    const by = ending.by === undefined ? '' : ` by ${nameOf(ending.by, names)}`
    return {
      key: 'ended',
      label,
      tone: ending.result === 'rejected' ? 'bad' : 'plain',
      sentence: `${label}${by} at ${humanize(ending.step)}.`,
      ...(ending.comment === undefined ? {} : { reason: ending.comment }),
      stamp: label,
    }
  }
  if (status.state === 'done') {
    const skipped = view.tracker.filter((step) => step.state === 'skipped').length
    return {
      key: 'done',
      label: 'Done',
      tone: 'good',
      sentence:
        skipped === 0
          ? `Done: all ${total} steps completed.`
          : `Done: ${total - skipped} steps completed, ${skipped} skipped.`,
      stamp: 'Done',
    }
  }
  if (status.state === 'withdrawn' || status.state === 'cancelled') {
    const label = humanize(status.state)
    const who = view.closedBy === undefined ? '' : ` by ${nameOf(view.closedBy, names)}`
    const why =
      view.closeReason === undefined || view.closeReason === '' ? '' : `: ${view.closeReason}`
    return { key: status.state, label, tone: 'plain', sentence: `${label}${who}${why}` }
  }
  const step = view.tracker.find((entry) => entry.key === status.currentStep)
  const place = `Step ${status.step} of ${total}: ${humanize(status.currentStep ?? 'the next step')}.`
  if (status.queue !== undefined) {
    return {
      key: 'stuck',
      label: 'Nobody can act',
      tone: 'bad',
      sentence: 'Nobody can act on this step. A flow owner has to give it to someone.',
      place,
    }
  }
  const late = step?.dueAt !== undefined && step.dueAt < reader.now
  return {
    ...(late
      ? { key: 'late', label: 'Overdue', tone: 'bad' }
      : { key: 'open', label: 'In progress', tone: 'info' }),
    sentence: waiting(view, reader),
    place,
  }
}

function waiting(view: InstanceView, reader: Reader): string {
  const { status, names } = view
  // A group step has deciders and no holder (AS-7).
  const group = groupOf(view.tracker.find((entry) => entry.key === status.currentStep))
  if (group !== undefined) {
    const people = group.pending.map((id) => ({ id, displayName: nameOf(id, names) }))
    const count = `${group.approvals} of ${group.required} approvals so far.`
    return people.length === 0
      ? count
      : `${count} Waiting for ${namesOr(people, reader.actor, 0, 'and')}.`
  }
  if (status.holder !== undefined) {
    return status.holder === reader.actor
      ? 'You are working on it.'
      : `${nameOf(status.holder, names)} is working on it.`
  }
  const people = reader.assignees ?? []
  if (people.length === 0) return 'Waiting for someone to open it.'
  const more = Math.max(0, (reader.assigneeCount ?? people.length) - people.length)
  return `Waiting for ${namesOr(people, reader.actor, more)}.`
}
