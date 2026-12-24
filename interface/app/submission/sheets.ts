// Issue #290, VT-2, VT-3, S14, WF-3, AS-7: the route as a carbon set, one
// sheet per step in definition order. A finished sheet is one line that opens;
// the open one holds the task; one not reached yet is blank. Each comment
// stands once, on the sheet of its step.

import type { InstanceView, Note, TimelineEntry, TrackerStep } from '../../client/client.js'
import { answers } from '../controls.js'
import { formModel, type JsonValue } from '../form.js'
import {
  conditionWords,
  groupOf,
  humanize,
  lateness,
  relativeDue,
  shortDate,
  trackerLabel,
} from '../format.js'
import { when } from '../parts.js'
import { signaturesOf } from '../signature.js'
import { actorName, sentence } from '../timeline.js'
import { avatar, type Child, h, icon, ply, relativeTime } from '../ui.js'
import type { Desk, Facts } from './desk.js'
import { endingOf } from './outcomes.js'
import { task } from './task.js'

const INSTANCE_SUBMITTED = 'instance.submitted@1'
const STEP_COMPLETED = 'step.completed@1'

export function carbonSet(desk: Desk, facts: Facts): HTMLElement {
  const { view } = facts
  return h(
    'ol',
    { class: 'set', dataset: { tracker: '' } },
    view.tracker.map((step, index) => sheet(desk, facts, step, index))
  )
}

const refused = (view: InstanceView, key: string): boolean => {
  const ending = endingOf(view)
  return ending?.step === key && ending.result === 'rejected'
}

/** What was asked, once no sheet is open to hold it (FM-7). */
export function answersSheet(desk: Desk, facts: Facts): HTMLElement | null {
  const { view, names } = facts
  if (view.status.currentStep !== undefined || view.fields.length === 0) return null
  const values = view.values as Readonly<Record<string, JsonValue>>
  return h(
    'section',
    { class: 'part', dataset: { answers: '' } },
    h('h2', null, 'Answers'),
    answers(formModel(undefined, '', values, view).fields, names, desk.ctx.now())
  )
}

/** What the log says about one step: who closed it last, when, and how. */
function closing(entries: readonly TimelineEntry[], key: string, first: boolean) {
  return entries.findLast(
    (entry) =>
      entry.undone !== true &&
      ((entry.type === STEP_COMPLETED && entry.step === key) ||
        (first && entry.type === INSTANCE_SUBMITTED))
  )
}

/** Whether the open step comes before this one. */
function later(view: InstanceView, index: number): boolean {
  const current = view.tracker.findIndex((step) => step.key === view.status.currentStep)
  return current >= 0 && index > current
}

function sheet(desk: Desk, facts: Facts, step: TrackerStep, index: number): HTMLElement {
  const { view } = facts
  const current = step.key === view.status.currentStep
  const body = current
    ? openSheet(desk, facts, step)
    : step.state === 'completed'
      ? finished(desk, facts, step, index)
      : blank(desk, facts, step, index)
  return h(
    'li',
    {
      class: `sheet ${ply(index)}${later(view, index) && step.state !== 'completed' ? ' sheet-later' : ''}`,
      dataset: {
        trackerStep: step.key,
        trackerState: step.state,
        current: current ? '' : undefined,
      },
    },
    h(
      'span',
      { class: 'sheet-tab', aria: { hidden: 'true' } },
      step.state !== 'completed'
        ? String(index + 1)
        : icon(refused(view, step.key) ? 'close' : 'check')
    ),
    body
  )
}

/** The signatures that the answers below the set do not show already (FM-8). */
const unshown = (view: InstanceView) =>
  (view.signatures ?? []).filter(
    (entry) =>
      view.status.currentStep !== undefined ||
      !view.fields.some((field) => field.key === entry.field)
  )

/** A finished sheet: who, what and when on one line, and the rest behind it. */
function finished(desk: Desk, facts: Facts, step: TrackerStep, index: number): HTMLElement {
  const { entries, names } = facts
  const now = desk.ctx.now()
  const closed = closing(entries, step.key, index === 0)
  const group = groupOf(step)
  const at = closed?.at ?? step.lastActivityAt
  const late = lateness(step.dueAt, at)
  const did =
    group !== undefined
      ? group.decisions
          .map((entry) => `${actorName(entry.actor, names)} ${said(entry.outcome)}`)
          .join(', ')
      : closed?.actor === undefined
        ? 'Done'
        : `${actorName(closed.actor, names)} ${closed.type === INSTANCE_SUBMITTED ? 'sent it' : sentence(closed)}`
  const facing: Child[] = []
  if (step.startAt !== undefined) {
    facing.push(
      when(step.startAt, `Arrived ${relativeTime(step.startAt, now)}`, 'tracker-start', {
        trackerStart: '',
      })
    )
  }
  if (closed !== undefined) facing.push(when(closed.at, `Done ${relativeTime(closed.at, now)}`))
  if (late !== undefined && step.dueAt !== undefined) {
    facing.push(when(step.dueAt, `Was due ${shortDate(step.dueAt, now)}`))
  }
  return h(
    'details',
    { class: 'sheet-body sheet-done', dataset: { part: `step-${step.key}` } },
    h(
      'summary',
      null,
      h(
        'span',
        { class: 'sheet-line' },
        h('h2', { class: 'tracker-key' }, humanize(step.key)),
        h('span', { class: 'sheet-did' }, did),
        at === undefined
          ? null
          : h(
              'span',
              { class: 'sheet-when' },
              late === undefined
                ? when(at, shortDate(at, now), '')
                : when(at, late, 'late', { trackerLate: '' })
            )
      ),
      notesOf(facts, step, new Set((group?.decisions ?? []).map((entry) => entry.comment)))
    ),
    h(
      'div',
      { class: 'sheet-more' },
      facing.length === 0 ? null : h('p', { class: 'sheet-times' }, facing),
      group === undefined ? null : deciders(facts, group, now),
      signaturesOf({ signatures: unshown(facts.view) }, step.key, names)
    )
  )
}

/** The outcome as a past act: "approved", "sent it back", "chose “Costed”". */
const said = (outcome: string): string => sentence({ outcome } as unknown as TimelineEntry)

/** A step that nobody works on: not reached, skipped, or left when it was closed. */
function blank(desk: Desk, facts: Facts, step: TrackerStep, index: number): HTMLElement {
  const { route, fields, view } = facts
  const skipped = step.state === 'skipped'
  // An outcome may lead past a step (WF-2).
  const { outcome: passed } = step as { readonly outcome?: string }
  const who = route[index]?.targets.join(', ')
  const open = view.status.currentStep !== undefined
  // A step that was open before a send back waits for its turn again (WF-3).
  const ahead = !skipped && later(view, index)
  const reached = !skipped && step.state !== 'not-reached' && !ahead
  // After an end that is not the last step, a blank sheet has nobody to wait for.
  const text = skipped
    ? 'Skipped'
    : ahead && step.state !== 'sent-back'
      ? (who ?? capital(trackerLabel('not-reached')))
      : reached && !open && step.state !== 'sent-back'
        ? 'It stopped here'
        : capital(trackerLabel(step.state))
  return h(
    'div',
    { class: 'sheet-body' },
    h(
      'p',
      { class: 'sheet-line' },
      h(
        'span',
        { class: 'tracker-key', role: 'heading', aria: { level: '2' } },
        humanize(step.key)
      ),
      h('span', { class: 'sheet-did tracker-state' }, text)
    ),
    step.condition === undefined
      ? null
      : h(
          'p',
          { class: 'tracker-condition small muted' },
          `Not needed: ${conditionWords(step.condition, fields)}`
        ),
    passed === undefined
      ? null
      : h(
          'p',
          { class: 'tracker-condition small muted', dataset: { trackerPassed: passed } },
          `Passed over: “${humanize(passed)}” led to a later step`
        ),
    notesOf(facts, step),
    signaturesOf(view, step.key, facts.names),
    step.startAt === undefined || ahead
      ? null
      : h(
          'p',
          { class: 'sheet-times' },
          when(
            step.startAt,
            `Arrived ${relativeTime(step.startAt, desk.ctx.now())}`,
            'tracker-start',
            { trackerStart: '' }
          )
        )
  )
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The open sheet: when it came and is due, what was said to it, and the task. */
function openSheet(desk: Desk, facts: Facts, step: TrackerStep): HTMLElement {
  const { view } = facts
  const now = desk.ctx.now()
  const group = groupOf(step)
  const times: Child[] = []
  if (view.status.state !== 'draft') {
    if (step.startAt !== undefined) {
      times.push(
        when(step.startAt, `Arrived ${relativeTime(step.startAt, now)}`, 'tracker-start', {
          trackerStart: '',
        })
      )
    }
    // The engine computes the due time (VT-2, SE-4, S12); the page only
    // labels it with its own clock.
    if (step.dueAt !== undefined) {
      times.push(
        when(
          step.dueAt,
          `Due ${shortDate(step.dueAt, now)} (${relativeDue(step.dueAt, now)})`,
          `tracker-due${step.dueAt < now ? ' late' : ''}`,
          { trackerDue: '' }
        )
      )
    }
    // The timers that fired, from the worker's record on the log (S12).
    if (step.reminderSentAt !== undefined) {
      times.push(
        when(
          step.reminderSentAt,
          `Reminded ${shortDate(step.reminderSentAt, now)}`,
          'tracker-reminder',
          { trackerReminder: '' }
        )
      )
    }
    if (step.escalatedAt !== undefined) {
      times.push(
        when(
          step.escalatedAt,
          `Escalated ${shortDate(step.escalatedAt, now)}`,
          'tracker-escalated',
          {
            trackerEscalated: '',
          }
        )
      )
    }
  }
  return h(
    'div',
    { class: 'sheet-body' },
    h(
      'div',
      { class: 'sheet-head' },
      h('h2', { class: 'tracker-key' }, humanize(step.key)),
      times.length === 0 ? null : h('p', { class: 'sheet-times' }, times)
    ),
    step.queue === undefined
      ? null
      : h(
          'p',
          { class: 'tracker-queue', dataset: { trackerQueue: step.queue } },
          'Nobody can receive this task. Give it to a person from the menu above.'
        ),
    notesOf(facts, step, new Set((group?.decisions ?? []).map((entry) => entry.comment))),
    group === undefined ? null : deciders(facts, group, now),
    task(desk, facts)
  )
}

/** The comments that belong to one step (VT-3, WF-3, I8), each of them once. */
function notesOf(
  facts: Facts,
  step: TrackerStep,
  shown: ReadonlySet<string | undefined> = new Set()
): HTMLElement | null {
  const { view, names } = facts
  const mine = view.notes.filter((note) => note.step === step.key && !shown.has(note.comment))
  if (mine.length === 0) return null
  return h(
    'span',
    { class: 'notes', dataset: { notes: '' } },
    mine.map((note) => noteLine(note, names))
  )
}

function noteLine(note: Note, names: Readonly<Record<string, string>>): HTMLElement {
  return h(
    'span',
    { class: 'note', dataset: { note: '', noteStep: note.step, noteActor: note.actor } },
    h('strong', { class: 'note-actor' }, `${actorName(note.actor, names)}: `),
    h('span', { class: 'note-comment', dataset: { noteComment: '' } }, note.comment)
  )
}

/** How many notes the reader may read (S14, I8), for a page that shows them on its sheets. */
export function notesCount(view: InstanceView): HTMLElement {
  return h('span', { hidden: true, dataset: { notesCount: '' } }, view.notes.length)
}

/** Who decided a group step and who has not (AS-7). */
function deciders(
  facts: Facts,
  group: NonNullable<ReturnType<typeof groupOf>>,
  now: number
): HTMLElement {
  const { names } = facts
  const person = (id: string): HTMLElement => avatar({ id, displayName: actorName(id, names) })
  return h(
    'div',
    { class: 'deciders', dataset: { deciders: '' } },
    // The head of the page counts while some are still to decide.
    group.pending.length > 0
      ? null
      : h('p', { class: 'small muted' }, `${group.approvals} of ${group.required} approvals`),
    h(
      'ul',
      null,
      group.decisions.map((entry) =>
        h(
          'li',
          { dataset: { decided: entry.actor } },
          person(entry.actor),
          h(
            'span',
            null,
            h('strong', null, actorName(entry.actor, names)),
            ` ${said(entry.outcome)} `,
            entry.at === undefined ? null : when(entry.at, relativeTime(entry.at, now)),
            entry.comment === undefined ? null : h('q', { class: 'quote' }, entry.comment)
          )
        )
      ),
      group.pending.map((id) =>
        h(
          'li',
          { class: 'muted', dataset: { undecided: id } },
          person(id),
          h('span', null, `${actorName(id, names)} has not decided yet`)
        )
      )
    )
  )
}
