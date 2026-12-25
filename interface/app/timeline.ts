// Issue #246, #290, S15, S16, VT-5, VT-6, I4, I13, D6: the log as a list. Each
// entry is one event in the one global order, as a sentence: who, what, at
// which step, when, and the words that came with it. It is a projection; it
// decides nothing.

import type { TimelineEntry } from '../client/client.js'
import { dayLabel, humanize, lateWords, nameOf, resultLabel, timelineLabel } from './format.js'
import { when } from './parts.js'
import { avatar, type Child, empty, h, relativeTime } from './ui.js'

/** The name of an actor; the worker and the server act for nobody. */
export function actorName(id: string, names?: Readonly<Record<string, string>>): string {
  return id.startsWith('system:') && names?.[id] === undefined ? 'CoForms' : nameOf(id, names)
}

/** Who did it, with the agent that did it for them (AG-2). */
export function withAgent(name: string, agent: { readonly name: string } | undefined): string {
  return agent === undefined ? name : `${name}, through ${agent.name},`
}

const POSITIVE = 'approve'

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** What happened in one entry, after the name of who did it. */
export function sentence(entry: TimelineEntry): string {
  const { outcome } = entry as { readonly outcome?: unknown }
  if (typeof outcome === 'string' && outcome !== '') {
    if (outcome === POSITIVE) return 'approved'
    if (outcome === 'reject') return 'rejected'
    if (outcome === 'send_back') return 'sent it back'
    // A send back that an outcome of the form made (ADR 0018) says both.
    if (entry.type === 'step.sent-back@1')
      return `chose ${humanize(outcome).toLowerCase()} and sent it back`
    if (outcome !== 'submit') return `chose “${humanize(outcome)}”`
  }
  const label = timelineLabel(entry.type)
  return entry.audience === 'deciders' ? `${label}, for the people who decide` : label
}

export function timelineList(options: {
  readonly entries: readonly TimelineEntry[]
  readonly now: number
  readonly names?: Readonly<Record<string, string>>
  /** Show the form each entry belongs to, as the change feed does (VT-6). */
  readonly flows?: boolean
  /** The control of one entry, such as Undo (S16). */
  readonly control?: (entry: TimelineEntry) => HTMLElement | undefined
  /** The sheets already show the comments, so the list leaves them out. */
  readonly withoutComments?: boolean
  /** Better words for one entry, from what the page knows beside the log. */
  readonly say?: (entry: TimelineEntry) => string | undefined
}): HTMLElement {
  const { entries, now, names } = options
  if (entries.length === 0) {
    return empty({ title: 'Nothing has happened yet.', dataset: { timelineEmpty: '' } })
  }
  return h(
    'ol',
    { class: 'timeline', dataset: { timeline: '' } },
    entries.map((entry) => {
      const parts: Child[] = []
      if (entry.undoes !== undefined) {
        parts.push(
          h(
            'span',
            { class: 'muted', dataset: { timelineUndoes: String(entry.undoes) } },
            `(event ${entry.undoes})`
          )
        )
      }
      if (entry.flow !== undefined && options.flows === true) {
        parts.push(
          h('a', { href: `/?changes=1&flow=${encodeURIComponent(entry.flow)}` }, entry.flow)
        )
      }
      // A definition change links to its difference (S15, DF-6).
      if (
        entry.type === 'config.definition.published@1' ||
        entry.type === 'config.definition.changed@1'
      ) {
        parts.push(
          h(
            'a',
            {
              class: 'timeline-diff',
              href: `/?flow=${encodeURIComponent(entry.flow ?? '')}&builder=1#diff`,
              dataset: { timelineDiff: '' },
            },
            'Difference'
          )
        )
      }
      const notes: Child[] = []
      if (entry.result !== undefined) {
        notes.push(
          h(
            'p',
            { class: 'small', dataset: { timelineResult: entry.result } },
            entry.result === 'rejected'
              ? 'The submission ended here.'
              : `${resultLabel(entry.result)}. The submission ended here.`
          )
        )
      }
      if (entry.comment !== undefined && options.withoutComments !== true) {
        notes.push(h('p', { class: 'timeline-comment quote' }, entry.comment))
      }
      if (entry.reason !== undefined && entry.reason !== entry.comment) {
        notes.push(h('p', { class: 'timeline-comment quote' }, entry.reason))
      }
      if (entry.call !== undefined) {
        notes.push(
          h(
            'p',
            { class: 'timeline-call small muted' },
            `${entry.call.operation} ${entry.call.outcome}`
          )
        )
      }
      // A side effect that already occurred is not reversed (A2): the entry
      // marks it with the person it reached.
      for (const effect of entry.alreadySent ?? []) {
        notes.push(
          h(
            'p',
            { class: 'small' },
            h(
              'span',
              { class: 'chip chip-warn', dataset: { alreadySent: effect.operation } },
              effect.status
            ),
            ` ${effect.operation}${effect.to === undefined ? '' : ` to ${nameOf(effect.to, names)}`}`
          )
        )
      }
      return h(
        'li',
        {
          class: 'timeline-entry',
          dataset: {
            timelineSeq: String(entry.seq),
            timelineType: entry.type,
            // An undone event stays in the log and shows as such (D6, I4).
            timelineUndone: entry.undone === true ? '' : undefined,
          },
        },
        entry.actor === undefined
          ? h('span', { class: 'timeline-dot', aria: { hidden: 'true' } })
          : avatar({ id: entry.actor, displayName: actorName(entry.actor, names) }),
        h(
          'div',
          { class: 'timeline-body' },
          h(
            'p',
            null,
            h(
              'strong',
              { class: 'timeline-actor' },
              entry.actor === undefined
                ? 'CoForms'
                : withAgent(actorName(entry.actor, names), entry.agent)
            ),
            ' ',
            h('span', { class: 'timeline-type' }, options.say?.(entry) ?? sentence(entry)),
            entry.step === undefined
              ? null
              : h('span', { class: 'timeline-step muted' }, ` ${humanize(entry.step)}`),
            entry.undone === true ? h('span', { class: 'muted' }, ' (undone)') : null,
            entry.receivedAt === undefined
              ? null
              : h(
                  'span',
                  { class: 'muted', dataset: { timelineReceived: '' } },
                  ` (${lateWords(entry)})`
                ),
            ' ',
            parts.flatMap((part) => [part, ' '])
          ),
          notes,
          options.control?.(entry)
        ),
        when(
          entry.at,
          now - entry.at < 86_400_000 && now >= entry.at
            ? relativeTime(entry.at, now)
            : capital(dayLabel(entry.at, now)),
          'timeline-at'
        )
      )
    })
  )
}
