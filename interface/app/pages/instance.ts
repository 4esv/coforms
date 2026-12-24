// Issue #106, #228, #244, #246, #260, #290, FM-3, FM-4, FM-7, VT-1 to VT-5,
// AS-2, AS-3, AS-7, WF-3, WF-4, WF-5, S09 to S16, OU-1, SE-1: one submission.
// The route is a carbon set: one sheet per step, in order, with who acted,
// when and what came of it. The open sheet holds the form and the outcomes.
// The log follows, and what else the reader may do stands beside it.
//
// The engine's read decides what shows and who may act; this page renders it,
// posts the intent a person chose, and reads again (A9, I5).

import {
  appendOperation,
  type InstanceView,
  instancePdfUrl,
  type MailRow,
  type Operation,
  RequestRefused,
  readFlow,
  readInstance,
  readInstanceMail,
  readInstanceTimeline,
  resendInstanceMail,
  type TimelineEntry,
  type TrackerStep,
} from '../../client/client.js'
import { answers, buildForm, clearErrors, type FormView, showRefusal } from '../controls.js'
import { formModel, type JsonValue } from '../form.js'
import {
  dayLabel,
  groupOf,
  humanize,
  mailLabel,
  nameOf,
  outcomeLabel,
  type RouteStep,
  reasonOf,
  relativeDue,
  remainingLabel,
  resultLabel,
  routeOf,
  statusLine,
  trackerLabel,
} from '../format.js'
import { presenceLine, showPresence } from '../presence.js'
import { type Row, readRows, readTitles } from '../rows.js'
import { type PageContext, slugOf } from '../shell.js'
import { localFirst } from '../sync.js'
import { actorName, sentence, timelineList } from '../timeline.js'
import {
  avatar,
  avatarStack,
  button,
  type Child,
  chip,
  field,
  h,
  icon,
  linkButton,
  type Person,
  ply,
  relativeTime,
  serial,
  type Tone,
} from '../ui.js'
import { submitLabel } from './start.js'

const DRAFT_EDITED = 'draft.edited@1'
const STEP_CLAIMED = 'step.claimed@1'
const STEP_DECIDED = 'step.decided@1'
const STEP_COMPLETED = 'step.completed@1'
const STEP_SENT_BACK = 'step.sent-back@1'
const STEP_TAKEN_OVER = 'step.taken-over@1'
const TASK_RELEASED = 'task.released@1'
const TASK_REASSIGNED = 'task.reassigned@1'
const INSTANCE_SUBMITTED = 'instance.submitted@1'
const INSTANCE_WITHDRAWN = 'instance.withdrawn@1'
const INSTANCE_CANCELLED = 'instance.cancelled@1'
const INSTANCE_UNDONE = 'instance.undone@1'
const EVENT_UNDONE = 'event.undone@1'

/** The reason the notification's Undo records (S16, WF-5). */
const TOAST_UNDO_REASON = 'Undone from the notification'

/** How long a notification outlives the reads that follow its action. */
const FLASH_MS = 8000

/** Everything one paint of the page reads. */
interface Facts {
  readonly view: InstanceView
  readonly names: Readonly<Record<string, string>>
  readonly entries: readonly TimelineEntry[]
  /** Why the log is not readable, when it is not (I8). */
  readonly entriesRefused: string | undefined
  readonly mail: readonly MailRow[]
  readonly row: Row | undefined
  readonly people: readonly Person[]
  readonly route: readonly RouteStep[]
}

type Fail = (error: unknown) => void

/** What the parts of the page share. */
interface Desk {
  readonly ctx: PageContext
  readonly slug: string
  readonly id: string
  /** Post one intent, then read again and say what happened (I5, S16). */
  readonly act: (
    type: string,
    payload: Readonly<Record<string, unknown>>,
    flash: string,
    fail: Fail
  ) => Promise<void>
  readonly render: (flash?: string) => Promise<void>
}

export async function render(ctx: PageContext): Promise<void> {
  const slug = slugOf(ctx.url)
  const id = ctx.url.searchParams.get('instance') ?? ''
  const { host, actor } = ctx
  host.classList.add('submission')
  const titles = ctx.session === undefined ? undefined : readTitles()
  let formRoute: Promise<readonly RouteStep[]> | undefined
  // The newest paint wins (#260, RT-1): an action reads again while the change
  // it made also reaches the page over the channel.
  let token = 0
  let held: { readonly text: string; readonly until: number } | undefined

  const paint = async (flash?: string): Promise<void> => {
    token += 1
    const mine = token
    if (flash !== undefined) held = { text: flash, until: performance.now() + FLASH_MS }
    const notice = held !== undefined && performance.now() < held.until ? held.text : undefined
    const gone = (): boolean => mine !== token || ctx.signal.aborted
    // The action just taken may end the reader's right to read: a send back
    // to the request form makes it the starter's private draft (ADR 0014, D1).
    // The page then keeps what it said and gives the reason (A4).
    let view: InstanceView
    try {
      view = await readInstance(id, actor)
    } catch (error: unknown) {
      if (gone()) return
      if (!(error instanceof RequestRefused && error.status === 403)) throw error
      const title = (await titles)?.get(slug)?.title ?? slug
      ctx.title(title)
      host.replaceChildren(
        ...(notice === undefined ? [] : [flashLine(notice), h('p', { class: 'toast' }, notice)]),
        h('div', { class: 'submission-head' }, serial(id), h('h1', null, title)),
        h(
          'p',
          { class: 'status', dataset: { notReadable: '' } },
          `You can no longer read this submission: ${reasonOf(error)}`
        ),
        linkButton({ label: 'Go to Home', href: '/', icon: 'home' })
      )
      return
    }
    const draft = view.status.state === 'draft'
    if (draft) {
      formRoute ??= readFlow(slug)
        .then((flow) => routeOf(flow.definition))
        .catch(() => [])
    }
    let entriesRefused: string | undefined
    const [entries, mail, rows, people, title, route] = await Promise.all([
      readInstanceTimeline(id, undefined, actor).catch((error: unknown) => {
        entriesRefused = reasonOf(error)
        return [] as readonly TimelineEntry[]
      }),
      readInstanceMail(id).catch(() => [] as readonly MailRow[]),
      ctx.session === undefined || draft ? undefined : readRows({ q: id, limit: 1 }),
      ctx.people(),
      titles?.then((all) => all.get(slug)?.title),
      formRoute ?? [],
    ])
    const row = rows?.find((entry) => entry.id === id)
    const named: Record<string, string> = {}
    for (const person of [row?.starter, row?.holder, ...(row?.assignees ?? [])]) {
      if (person !== undefined) named[person.id] = person.displayName
    }
    const names = await ctx.names({ ...named, ...view.names })
    if (gone()) return
    const facts: Facts = {
      view: { ...view, names },
      names,
      entries,
      entriesRefused,
      mail,
      row,
      people,
      route,
    }
    const heading = title ?? row?.flowTitle ?? slug
    ctx.title(`No. ${serial(id).textContent?.replace('No. ', '') ?? ''} ${heading}`)
    const open = new Set(
      [...host.querySelectorAll<HTMLDetailsElement>('details[data-part]')].flatMap((part) =>
        part.open ? [part.dataset.part] : []
      )
    )
    const again = host.querySelector('details[data-part]') !== null
    host.replaceChildren(...page(desk, facts, heading, notice))
    if (again) {
      for (const part of host.querySelectorAll<HTMLDetailsElement>('details[data-part]')) {
        part.open = open.has(part.dataset.part)
      }
    }
    // Who else looks at this submission (RT-2), and the changes that reach it
    // (RT-1): a change made elsewhere reads again once no control of the page
    // has the focus, so typing is never clobbered (A4).
    const channel = ctx.watch(
      { instance: id },
      () => whenIdle(host, () => void paint().catch(() => undefined)),
      (list) => {
        const line = host.querySelector<HTMLElement>('[data-presence]')
        if (line !== null) showPresence(line, list, actor)
      }
    )
    channel.presence(view.status.currentStep)
  }

  const desk: Desk = {
    ctx,
    slug,
    id,
    render: paint,
    act: async (type, payload, flash, fail) => {
      const intent: Operation = {
        id: ctx.ids(),
        type,
        at: ctx.clock(),
        actor,
        payload: { instanceId: id, ...payload },
      }
      const controls = [...host.querySelectorAll<HTMLButtonElement>('button:not([disabled])')]
      for (const control of controls) control.disabled = true
      try {
        await appendOperation(intent)
      } catch (error: unknown) {
        for (const control of controls) control.disabled = false
        // A stale or refused action that names no field reads again: the page
        // shows the state the log now holds (I5, FM-4). A field error stays
        // beside the control the engine named.
        if (error instanceof RequestRefused && error.status === 409 && error.errors.length === 0) {
          await paint(reasonOf(error))
          return
        }
        fail(error)
        return
      }
      await paint(flash)
    },
  }
  await paint()
}

/** Run now when no control of the page has the focus, else after it loses it (A4, RT-3). */
function whenIdle(host: HTMLElement, run: () => void): void {
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    host.contains(active) &&
    active.matches('input, textarea, select')
  ) {
    active.addEventListener('focusout', () => run(), { once: true })
    return
  }
  run()
}

/** The announcement of an action, for a screen reader; the notification shows it. */
function flashLine(text: string): HTMLElement {
  return h('p', { class: 'status sr-only' }, text)
}

function page(
  desk: Desk,
  facts: Facts,
  title: string,
  flash: string | undefined
): readonly HTMLElement[] {
  const { view, names, entries, row } = facts
  const { ctx, id } = desk
  const now = ctx.now()
  const started = entries.find((entry) => entry.type === 'instance.started@1')
  const starter = row?.starter?.id ?? started?.actor
  const sent = entries.findLast((entry) => entry.type === INSTANCE_SUBMITTED)
  const at = row?.submittedAt ?? sent?.at ?? started?.at
  const parts: (HTMLElement | null)[] = [
    flash === undefined ? null : flashLine(flash),
    flash === undefined ? null : notification(desk, view, flash),
    h(
      'div',
      { class: 'submission-head' },
      h(
        'div',
        { class: 'submission-id' },
        serial(id),
        stateChip(view, now),
        h(
          'a',
          {
            class: 'btn btn-quiet print-pdf',
            href: instancePdfUrl(id),
            target: '_blank',
            rel: 'noopener',
            dataset: { printPdf: '' },
          },
          icon('print'),
          'Print / PDF'
        )
      ),
      h('h1', null, title),
      h('p', { class: 'instance-status', dataset: { statusLine: '' } }, statusLine(view)),
      starter === undefined
        ? null
        : h(
            'p',
            { class: 'submission-by' },
            avatar({ id: starter, displayName: actorName(starter, names) }),
            h('span', null, actorName(starter, names)),
            at === undefined
              ? null
              : h(
                  'span',
                  { class: 'muted' },
                  `${sent === undefined ? 'started this' : 'sent this'} ${relativeTime(at, now)}`
                )
          ),
      presenceLine()
    ),
    notes(facts),
    ...(view.status.currentStep === undefined ? [ended(desk, facts)] : reboundNotice(view)),
  ]
  const actions = moreActions(desk, facts)
  parts.push(
    h(
      'div',
      { class: actions.length === 0 ? 'desk' : 'desk desk-aside' },
      h(
        'div',
        { class: 'desk-main' },
        carbonSet(desk, facts),
        log(desk, facts),
        messages(desk, facts)
      ),
      actions.length === 0 ? null : h('aside', { class: 'desk-more' }, actions)
    )
  )
  return parts.filter((part) => part !== null)
}

/** Where the submission stands, in one word or two. */
function stateChip(view: InstanceView, now: number): HTMLElement {
  const { status } = view
  const words: Readonly<Record<string, readonly [string, Tone]>> = {
    draft: ['Draft', 'plain'],
    done: ['Finished', 'good'],
    withdrawn: ['Withdrawn', 'plain'],
    cancelled: ['Cancelled', 'plain'],
  }
  if (status.result === 'rejected') return chip('Rejected', 'bad')
  if (status.result !== undefined) return chip(humanize(status.result), 'plain')
  const known = words[status.state]
  if (known !== undefined) return chip(...known)
  if (status.queue !== undefined) return chip('Nobody can act', 'bad')
  const current = view.tracker.find((step) => step.key === status.currentStep)
  if (current?.dueAt !== undefined && current.dueAt < now) return chip('Overdue', 'bad')
  return chip('In progress', 'info')
}

/**
 * The notification after an action (S16): what happened and Undo, while the
 * read says the reader may undo the action they just made. The timeline keeps
 * Undo with a typed reason after it is gone (WF-5).
 */
function notification(desk: Desk, view: InstanceView, flash: string): HTMLElement {
  const { ctx } = desk
  const { undoable } = view
  const offered =
    undoable !== undefined && undoable.actor === ctx.actor && undoable.until > ctx.now()
  const bar = h(
    'p',
    { class: 'toast', role: 'status', dataset: { toast: '' } },
    /[.!?]$/.test(flash) ? flash : `${flash}.`
  )
  if (offered) {
    bar.append(
      ' ',
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-quiet',
          dataset: { toastUndo: '' },
          onClick: () => {
            void desk.act(
              EVENT_UNDONE,
              { eventId: undoable.seq, reason: TOAST_UNDO_REASON, version: view.version },
              'Undone',
              (error) => bar.append(h('span', { class: 'error' }, reasonOf(error)))
            )
          },
        },
        'Undo.'
      )
    )
  }
  return bar
}

/** The notes the reader may read (VT-3, WF-3), and always their count (S14, I8). */
function notes(facts: Facts): HTMLElement {
  const { view, names } = facts
  // The stamp says why the submission ended, so the note does not say it again.
  const shown = view.notes.filter(
    (note) => note.step !== view.ended?.step || note.comment !== view.ended.comment
  )
  return h(
    'div',
    { class: 'notes-part' },
    h(
      'span',
      { class: 'notes-count', hidden: true, dataset: { notesCount: '' } },
      view.notes.length
    ),
    shown.length === 0
      ? null
      : h(
          'ul',
          { class: 'notes', dataset: { notes: '' } },
          shown.map((note) =>
            h(
              'li',
              { class: 'note', dataset: { note: '', noteStep: note.step, noteActor: note.actor } },
              avatar({ id: note.actor, displayName: actorName(note.actor, names) }),
              h(
                'div',
                null,
                h(
                  'p',
                  { class: 'small' },
                  h('strong', { class: 'note-actor' }, actorName(note.actor, names)),
                  h('span', { class: 'note-step muted' }, ` to ${humanize(note.step)}`)
                ),
                h('p', { class: 'note-comment', dataset: { noteComment: '' } }, note.comment)
              )
            )
          )
        )
  )
}

/** Done, or what closed it, who, why, and Undo for the closer (S13, WF-4, WF-5). */
function ended(desk: Desk, facts: Facts): HTMLElement | null {
  const { view, names } = facts
  if (view.ended !== undefined) return stamp(view.ended, facts, desk.ctx.now())
  if (view.status.state === 'done') {
    return h('p', { class: 'done', dataset: { done: '' } }, 'Done')
  }
  if (view.withdrawal === undefined) return null
  const kind = view.withdrawal === 'cancelled' ? 'cancelled' : 'withdrawn'
  const status = h('p', { class: 'status' })
  const undoable =
    view.closedBy === desk.ctx.actor &&
    view.undoUntil !== undefined &&
    view.undoUntil > desk.ctx.now()
  return h(
    'section',
    { class: 'close', dataset: { close: '', withdrawal: kind } },
    h('h2', null, kind === 'cancelled' ? 'Cancelled' : 'Withdrawn'),
    view.closedBy === undefined
      ? null
      : h(
          'p',
          { class: 'close-by', dataset: { closeBy: view.closedBy } },
          `Closed by ${actorName(view.closedBy, names)}`
        ),
    view.closeReason === undefined || view.closeReason === ''
      ? null
      : h(
          'p',
          { class: 'close-reason', dataset: { closeReason: '' } },
          `Reason: ${view.closeReason}`
        ),
    undoable
      ? button({
          label: 'Undo',
          icon: 'undo',
          dataset: { undo: '' },
          onClick: () => {
            void desk.act(INSTANCE_UNDONE, { version: view.version }, 'Undone', (error) =>
              showRefusal(status, status, error)
            )
          },
        })
      : null,
    status
  )
}

/** How an outcome ended the submission (WF-2, ADR 0018): the result, who, where, when and why. */
function stamp(end: NonNullable<InstanceView['ended']>, facts: Facts, now: number): HTMLElement {
  return h(
    'section',
    { class: 'close', dataset: { ended: end.result, done: '' } },
    h('h2', null, resultLabel(end.result)),
    h(
      'p',
      { class: 'close-by' },
      end.by === undefined ? null : `By ${actorName(end.by, facts.names)} at `,
      end.by === undefined ? 'At ' : null,
      `${humanize(end.step)}, `,
      time(end.at, relativeTime(end.at, now), 'muted')
    ),
    end.comment === undefined
      ? null
      : h('p', { class: 'close-reason', dataset: { endedComment: '' } }, end.comment)
  )
}

/** The rebind the read carries (RT-6, S04), narrowed from the generated type. */
function reboundOf(value: unknown):
  | {
      readonly misfits: readonly { readonly key: string; readonly reason: string }[]
      readonly newRequired: readonly string[]
    }
  | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { misfits, newRequired } = value as { misfits?: unknown; newRequired?: unknown }
  return {
    misfits: Array.isArray(misfits)
      ? misfits.filter(
          (entry): entry is { key: string; reason: string } =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as { key?: unknown }).key === 'string' &&
            typeof (entry as { reason?: unknown }).reason === 'string'
        )
      : [],
    newRequired: Array.isArray(newRequired)
      ? newRequired.filter((key): key is string => typeof key === 'string')
      : [],
  }
}

/**
 * The draft moved to a newer version of the form since it was opened (RT-6,
 * S04). The page says so, highlights what needs an answer and deletes nothing
 * (A7); the engine kept every value.
 */
function reboundNotice(view: InstanceView): readonly (HTMLElement | null)[] {
  const rebound = view.status.state === 'draft' ? reboundOf(view.rebound) : undefined
  if (rebound === undefined) return []
  const count = rebound.newRequired.length
  const labels = new Map(view.fields.map((entry) => [entry.key, entry.label]))
  return [
    h(
      'p',
      { class: 'warning', dataset: { formChanged: '' } },
      count === 0
        ? 'This form changed.'
        : `This form changed. ${count === 1 ? 'One new field needs' : `${count} new fields need`} your answer.`
    ),
    rebound.misfits.length === 0
      ? null
      : h(
          'ul',
          { class: 'misfits', dataset: { misfits: '' } },
          rebound.misfits.map((misfit) => {
            const value = view.values[misfit.key]
            return h(
              'li',
              { dataset: { misfit: misfit.key } },
              `${labels.get(misfit.key) ?? humanize(misfit.key)}: ${misfit.reason}. ${value === undefined ? 'The value is kept.' : `The value ${JSON.stringify(value)} is kept.`}`
            )
          })
        ),
  ]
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

/**
 * The route as a carbon set (VT-2, S14): one sheet per step in definition
 * order. A finished sheet says who acted and what they chose; the open one
 * holds the task; one not reached yet is blank.
 */
function carbonSet(desk: Desk, facts: Facts): HTMLElement {
  const { view } = facts
  return h(
    'ol',
    { class: 'set', dataset: { tracker: '' } },
    view.tracker.map((step, index) => sheet(desk, facts, step, index))
  )
}

function sheet(desk: Desk, facts: Facts, step: TrackerStep, index: number): HTMLElement {
  const { view, names, entries, row } = facts
  const now = desk.ctx.now()
  const current = step.key === view.status.currentStep
  const closed = step.state === 'completed' ? closing(entries, step.key, index === 0) : undefined
  const group = groupOf(step)
  const lines: Child[] = []

  if (closed?.actor !== undefined) {
    const sentBy = closed.type === INSTANCE_SUBMITTED ? 'sent it' : sentence(closed)
    lines.push(
      h(
        'p',
        { class: 'sheet-who' },
        avatar({ id: closed.actor, displayName: actorName(closed.actor, names) }),
        h(
          'span',
          null,
          h('strong', null, actorName(closed.actor, names)),
          ` ${sentBy} `,
          time(closed.at, relativeTime(closed.at, now), 'muted')
        )
      )
    )
    if (closed.comment !== undefined) lines.push(h('p', { class: 'quote' }, closed.comment))
  }
  if (step.holder !== undefined && closed === undefined) {
    lines.push(
      h(
        'p',
        { class: 'sheet-who tracker-holder' },
        avatar({ id: step.holder, displayName: actorName(step.holder, names) }),
        h('span', null, `held by ${actorName(step.holder, names)}`)
      )
    )
  } else if (current && group === undefined && (row?.assignees?.length ?? 0) > 0) {
    const people = row?.assignees ?? []
    lines.push(
      h(
        'p',
        { class: 'sheet-who' },
        avatarStack(people),
        h('span', null, `Waits for ${people.map((person) => person.displayName).join(', ')}`)
      )
    )
  }
  if (group !== undefined) lines.push(deciders(facts, group, now))
  if (step.queue !== undefined) {
    lines.push(
      h(
        'p',
        { class: 'tracker-queue', dataset: { trackerQueue: step.queue } },
        'Unroutable: nobody can receive this task'
      )
    )
  }
  if (step.condition !== undefined) {
    lines.push(
      h(
        'p',
        { class: 'tracker-condition small muted' },
        'skipped when ',
        h('code', null, JSON.stringify(step.condition))
      )
    )
  }
  if (step.outcome !== undefined) {
    lines.push(
      h(
        'p',
        { class: 'tracker-condition small muted', dataset: { trackerPassed: step.outcome } },
        `Passed over: ${humanize(step.outcome).toLowerCase()} led to a later step`
      )
    )
  }
  if (step.comment !== undefined) {
    lines.push(h('p', { class: 'tracker-comment quote' }, step.comment))
  }

  const times: Child[] = []
  if (step.startAt !== undefined) {
    times.push(
      time(step.startAt, `started ${relativeTime(step.startAt, now)}`, 'tracker-start', {
        trackerStart: '',
      })
    )
  }
  if (step.lastActivityAt !== undefined && current) {
    times.push(
      time(
        step.lastActivityAt,
        `last activity ${relativeTime(step.lastActivityAt, now)}`,
        'tracker-activity',
        { trackerActivity: '' }
      )
    )
  }
  // The engine computes the due time (VT-2, SE-4, S12); the page only labels
  // it with its own clock, and the absolute time stays in the tooltip.
  if (step.dueAt !== undefined) {
    times.push(
      time(
        step.dueAt,
        `Due ${dayLabel(step.dueAt, now)} (${relativeDue(step.dueAt, now)})`,
        `tracker-due${current && step.dueAt < now ? ' overdue' : ''}`,
        { trackerDue: '' }
      )
    )
  }
  // The timers that fired, from the worker's record on the log (S12).
  if (step.reminderSentAt !== undefined) {
    times.push(
      time(
        step.reminderSentAt,
        `Reminder sent ${dayLabel(step.reminderSentAt, now)}`,
        'tracker-reminder',
        { trackerReminder: '' }
      )
    )
  }
  if (step.escalatedAt !== undefined) {
    times.push(
      time(
        step.escalatedAt,
        `Escalated ${dayLabel(step.escalatedAt, now)}`,
        'tracker-escalated overdue',
        { trackerEscalated: '' }
      )
    )
  }
  const word =
    current && view.status.state === 'draft'
      ? 'yours to fill in'
      : current && group !== undefined
        ? 'waiting for decisions'
        : view.ended?.step === step.key
          ? resultLabel(view.ended.result).toLowerCase()
          : trackerLabel(step.state)
  return h(
    'li',
    {
      class: `sheet ${ply(index)}`,
      dataset: {
        trackerStep: step.key,
        trackerState: step.state,
        current: current ? '' : undefined,
      },
    },
    h(
      'span',
      { class: 'sheet-tab', aria: { hidden: 'true' } },
      step.state === 'completed' &&
        !(view.ended?.step === step.key && view.ended.result === 'rejected')
        ? icon('check')
        : String(index + 1)
    ),
    h(
      'div',
      { class: 'sheet-body' },
      h(
        'div',
        { class: 'sheet-head' },
        h('h2', { class: 'tracker-key' }, humanize(step.key)),
        h('span', { class: 'tracker-state' }, word)
      ),
      lines,
      times.length === 0 ? null : h('p', { class: 'sheet-times' }, times),
      current ? task(desk, facts) : null
    )
  )
}

function time(
  at: number,
  text: string,
  name: string,
  dataset: Readonly<Record<string, string>> = {}
): HTMLElement {
  const iso = new Date(at).toISOString()
  return h('time', { class: name, dateTime: iso, title: iso, dataset }, text)
}

/** Who decided a group step and who has not (AS-7). */
function deciders(
  facts: Facts,
  group: NonNullable<ReturnType<typeof groupOf>>,
  now: number
): HTMLElement {
  const { names } = facts
  return h(
    'div',
    { class: 'deciders', dataset: { deciders: '' } },
    h('p', { class: 'small' }, `${group.approvals} of ${group.required} approvals`),
    h(
      'ul',
      null,
      group.decisions.map((entry) =>
        h(
          'li',
          { dataset: { decided: entry.actor } },
          avatar({ id: entry.actor, displayName: actorName(entry.actor, names) }),
          h(
            'span',
            null,
            h('strong', null, actorName(entry.actor, names)),
            ` ${outcomeLabel(entry.outcome).toLowerCase()} `,
            entry.at === undefined ? null : time(entry.at, relativeTime(entry.at, now), 'muted'),
            entry.comment === undefined ? null : h('q', { class: 'quote' }, entry.comment)
          )
        )
      ),
      group.pending.map((person) =>
        h(
          'li',
          { class: 'muted', dataset: { undecided: person } },
          avatar({ id: person, displayName: actorName(person, names) }),
          h('span', null, `${actorName(person, names)} has not decided`)
        )
      )
    )
  )
}

/** The open sheet: the answers so far, the fields of this step, and what to do with it. */
function task(desk: Desk, facts: Facts): HTMLElement {
  const { view, names, people, row } = facts
  const { ctx } = desk
  const stepKey = view.status.currentStep ?? ''
  // The read serves JSON values (FM-7). The generated type widens them to
  // unknown, so the form narrows them at this seam and checks nothing.
  const values = view.values as Readonly<Record<string, JsonValue>>
  const model = formModel(undefined, stepKey, values, view)
  const status = h('p', { class: 'status', role: 'status' })
  if (view.status.state === 'draft') {
    const form = buildForm(model, (entry) => entry.editable, people)
    draftActions(desk, facts, form, status)
    return form.form
  }
  const locked = (entry: { readonly editable: boolean }): boolean => !entry.editable
  const all = [...model.fields, ...model.sections.flatMap((group) => group.fields)]
  const known = all.filter(locked)
  const form = buildForm(
    {
      ...model,
      fields: model.fields.filter((entry) => entry.editable),
      sections: model.sections
        .map((group) => ({ ...group, fields: group.fields.filter((entry) => entry.editable) }))
        .filter((group) => group.fields.length > 0),
    },
    () => true,
    people
  )
  if (known.length > 0) form.form.prepend(answers(known, names))
  const fail: Fail = (error) => form.refuse(status, error)
  const bar: Child[] = []
  const holder = view.status.holder
  const mine = holder === ctx.actor
  const { canDecide } = view as { readonly canDecide?: unknown }
  if (canDecide === true) {
    // A decider of a group step decides with no claim first (AS-7).
    const comment = h('textarea', {
      name: 'decision-comment',
      rows: 2,
      dataset: { decisionComment: '' },
    })
    form.form.append(field({ label: commentLabel(view), control: comment }))
    for (const outcome of view.allowedOutcomes) {
      bar.push(
        outcomeButton(view, outcome, () => {
          const words = comment.value.trim()
          if (words === '' && needsComment(view, outcome)) {
            askComment(comment, status, outcome)
            return
          }
          void desk.act(
            STEP_DECIDED,
            {
              version: view.version,
              outcome,
              ...(words === '' ? {} : { comment: words }),
            },
            outcomeLabel(outcome),
            fail
          )
        })
      )
    }
  } else if (mine) {
    // How many outcomes the read offers the holder (AC-4, S11): the scopes
    // decide, so a reviewer with only send back counts none.
    form.form.append(
      h(
        'span',
        { class: 'outcome-count', hidden: true, dataset: { outcomeCount: '' } },
        view.allowedOutcomes.length
      )
    )
    // A step whose outcomes lead somewhere takes a comment with them (WF-2, ADR 0018).
    const comment =
      view.transitions === undefined
        ? undefined
        : h('textarea', { name: 'outcome-comment', rows: 2, dataset: { outcomeComment: '' } })
    if (comment !== undefined) {
      form.form.append(field({ label: commentLabel(view), control: comment }))
    }
    for (const outcome of view.allowedOutcomes) {
      bar.push(
        outcomeButton(view, outcome, () => {
          // A send back needs a step and a comment, so its button leads there (WF-3).
          const back = form.form.parentElement?.querySelector<HTMLDetailsElement>(
            '[data-send-back-section]'
          )
          if (outcome === 'send_back' && back !== undefined && back !== null) {
            back.open = true
            back.querySelector('textarea')?.focus()
            return
          }
          const words = comment?.value.trim() ?? ''
          if (comment !== undefined && words === '' && needsComment(view, outcome)) {
            askComment(comment, status, outcome)
            return
          }
          void desk.act(
            STEP_COMPLETED,
            {
              version: view.version,
              outcome,
              values: form.read(),
              ...(words === '' ? {} : { comment: words }),
            },
            outcomeLabel(outcome),
            fail
          )
        })
      )
    }
  } else if (holder === undefined && groupOf(currentOf(view)) === undefined && mayClaim(ctx, row)) {
    bar.push(
      button({
        label: 'Claim',
        kind: 'primary',
        dataset: { claim: '' },
        onClick: () => {
          void desk.act(STEP_CLAIMED, { expectedVersion: view.version }, 'Claimed', fail)
        },
      })
    )
  }
  // The holder, or a flow owner, returns the task to the pool (WF-5, AS-2).
  if (view.canRelease) {
    bar.push(
      button({
        label: 'Release',
        dataset: { release: '' },
        onClick: () => {
          void desk.act(TASK_RELEASED, { version: view.version }, 'Released', fail)
        },
      })
    )
  }
  form.form.append(
    ...(bar.length === 0 ? [] : [h('div', { class: 'action-bar' }, bar, status)]),
    ...(bar.length === 0 ? [status] : [])
  )
  if (!mine || view.previousSteps.length === 0) return form.form
  return h('div', null, form.form, sendBack(desk, view))
}

/** Whether the engine will ask for a comment with an outcome (WF-2, WF-3, ADR 0018). */
function needsComment(view: InstanceView, outcome: string): boolean {
  const leads = view.transitions?.[outcome]
  if (leads === undefined) return false
  return (
    leads.comment === 'required' ||
    (leads.to !== undefined && view.previousSteps.includes(leads.to))
  )
}

/** The label of the comment, with the outcomes that need it. */
function commentLabel(view: InstanceView): string {
  const asking = view.allowedOutcomes.filter((outcome) => needsComment(view, outcome))
  if (asking.length === 0) return 'Comment (optional)'
  return `Comment (needed for ${asking.map((outcome) => humanize(outcome).toLowerCase()).join(', ')})`
}

function askComment(comment: HTMLTextAreaElement, status: HTMLElement, outcome: string): void {
  status.textContent = `Say why you choose ${humanize(outcome).toLowerCase()}`
  comment.setAttribute('aria-invalid', 'true')
  comment.focus()
}

const currentOf = (view: InstanceView): TrackerStep | undefined =>
  view.tracker.find((step) => step.key === view.status.currentStep)

/**
 * Whether to offer the claim (AS-2). Where the list names everyone who may act
 * and the reader is not one of them, the control would only be refused.
 */
function mayClaim(ctx: PageContext, row: Row | undefined): boolean {
  const count = (row as { readonly assigneeCount?: unknown } | undefined)?.assigneeCount
  if (row?.assignees === undefined || typeof count !== 'number') return true
  if (count === 0 || row.assignees.length < count) return true
  return row.assignees.some((person) => person.id === ctx.actor)
}

function outcomeButton(
  view: InstanceView,
  outcome: string,
  onClick: () => void
): HTMLButtonElement {
  const leads = view.transitions?.[outcome]
  // The button that says yes stands out; one that hands the work to another step does not.
  const aside = outcome === 'send_back' || leads?.to !== undefined
  const refuses =
    leads?.end === 'rejected' || outcome === 'reject' || outcome === 'decline' || outcome === 'deny'
  return button({
    label: humanize(outcome),
    ...(refuses ? { kind: 'danger' } : aside ? {} : { kind: 'primary' }),
    dataset: { outcome },
    onClick,
  })
}

/**
 * The draft of the starter (ADR 0014, RT-3, FM-4): every change saves itself,
 * Save posts the values as one edit, and the submit carries the version the
 * page read (I5). The engine validates and routes.
 */
function draftActions(desk: Desk, facts: Facts, form: FormView, status: HTMLElement): void {
  const { ctx, id, slug } = desk
  const { view, route } = facts
  const { store } = ctx.sync
  const draft = { started: true, version: view.version }
  const local = localFirst({
    sync: ctx.sync,
    view: form,
    status,
    slug,
    instanceId: id,
    draft,
    actor: ctx.actor,
    clock: ctx.clock,
    ids: ctx.ids,
    submitted: () => {
      void store?.forgetDraft(id)
      void desk.render('Submitted')
    },
  })
  // The device's unacknowledged edits win over the server's copy (RT-4, I15):
  // they are queued and will reach it.
  void store?.readDraft(id).then((held) => {
    if (held === undefined || held.state !== 'saved') return
    form.set(held.values)
    form.mark(undefined, 'saved')
    status.textContent = 'Saved on this device'
    draft.version = Math.max(draft.version, held.version)
    void ctx.sync.flush()
  })
  const save = async (): Promise<void> => {
    clearErrors(form.form)
    const values = form.read()
    await store?.saveDraft(id, values, 'saved', draft.version)
    await local.post({
      id: ctx.ids(),
      type: DRAFT_EDITED,
      at: ctx.clock(),
      actor: ctx.actor,
      payload: { instanceId: id, values },
    })
  }
  form.form.append(
    h(
      'div',
      { class: 'action-bar' },
      button({
        label: route.length === 0 ? 'Send' : submitLabel(route),
        kind: 'primary',
        icon: 'send',
        dataset: { submit: '' },
        onClick: () => local.submit(),
      }),
      button({ label: 'Save', dataset: { saveDraft: '' }, onClick: () => void save() }),
      status
    )
  )
  const rebound = reboundOf(view.rebound)
  for (const key of rebound?.newRequired ?? []) {
    const row = form.row(key)
    if (row !== undefined) row.dataset.newRequired = 'true'
  }
  for (const misfit of rebound?.misfits ?? []) {
    const row = form.row(misfit.key)
    if (row !== undefined) row.dataset.misfit = 'true'
  }
}

const wide = (): boolean => globalThis.matchMedia?.('(min-width: 900px)').matches ?? true

/** One further action: closed on a phone, open where there is room beside the set. */
function part(name: string, label: string, ...children: Child[]): HTMLDetailsElement {
  return h(
    'details',
    { class: 'more-part', open: wide(), dataset: { part: name } },
    h('summary', null, label),
    children
  )
}

/** A small form that posts one intent, with its refusal beside it. */
function intentForm(
  submit: HTMLButtonElement,
  controls: readonly Child[],
  post: (fail: Fail) => void
): HTMLFormElement {
  const status = h('p', { class: 'status', role: 'status' })
  const form = h(
    'form',
    {
      onSubmit: (event) => {
        event.preventDefault()
        if (submit.disabled) return
        post((error) => showRefusal(status, form, error))
      },
    },
    controls,
    submit,
    status
  )
  return form
}

/** What else the read lets the reader do; the engine still decides each write (A9). */
function moreActions(desk: Desk, facts: Facts): readonly HTMLElement[] {
  const { view, people } = facts
  const { ctx, id } = desk
  const parts: HTMLElement[] = []
  if (view.status.currentStep === undefined) return parts

  // An assignee may take over a task that another person holds when the step
  // allows it (S10, AS-3); the engine still measures the idle period.
  if (view.canTakeOver) {
    const remaining =
      view.takeoverAvailableAt === undefined ? 0 : view.takeoverAvailableAt - ctx.now()
    const reason = h('textarea', {
      name: 'reason',
      required: true,
      rows: 2,
      dataset: { takeoverReason: '' },
    })
    const submit = button({
      label: 'Take over',
      type: 'submit',
      disabled: remaining > 0,
      dataset: { takeover: '' },
    })
    const box = part(
      'takeover',
      'Take over',
      remaining > 0
        ? h(
            'p',
            { class: 'takeover-wait small', dataset: { takeoverWait: '' } },
            `The holder must be idle before a takeover: ${remainingLabel(remaining)} left.`
          )
        : null,
      intentForm(submit, [field({ label: 'Reason (required)', control: reason })], (fail) => {
        const why = reason.value.trim()
        if (why === '') return
        void desk.act(
          STEP_TAKEN_OVER,
          { reason: why, version: view.version },
          `Taken over: ${why}`,
          fail
        )
      })
    )
    box.dataset.takeoverSection = ''
    parts.push(box)
  }

  // A flow owner gives the task to a person, with a reason (WF-5).
  if (view.canReassign) {
    const to =
      people.length === 0
        ? h('input', {
            type: 'text',
            name: 'reassign-to',
            required: true,
            dataset: { reassignTo: '' },
          })
        : h(
            'select',
            { name: 'reassign-to', required: true, dataset: { reassignTo: '' } },
            h('option', { value: '' }, 'Choose a person'),
            people.map((person) => h('option', { value: person.id }, person.displayName))
          )
    const reason = h('textarea', {
      name: 'reassign-reason',
      required: true,
      rows: 2,
      dataset: { reassignReason: '' },
    })
    const box = part(
      'reassign',
      'Reassign',
      intentForm(
        button({ label: 'Reassign', type: 'submit', dataset: { reassign: '' } }),
        [
          field({
            label: 'To',
            control: to,
            ...(people.length === 0 ? { hint: 'A principal id, such as user:ana' } : {}),
          }),
          field({ label: 'Reason (required)', control: reason }),
        ],
        (fail) => {
          const target = to.value.trim()
          void desk.act(
            TASK_REASSIGNED,
            { version: view.version, to: target, reason: reason.value.trim() },
            `Reassigned to ${nameOf(target, facts.names)}`,
            fail
          )
        }
      )
    )
    box.dataset.reassignSection = ''
    parts.push(box)
  }

  // The starter withdraws, with an optional reason; a holder of
  // `instance.cancel` cancels, with a required one (S13, WF-4, AC-5).
  const close = (
    action: 'withdraw' | 'cancel',
    label: string,
    done: string,
    type: string
  ): void => {
    const required = action === 'cancel'
    const reason = h('textarea', {
      name: 'reason',
      required,
      rows: 2,
      dataset: action === 'withdraw' ? { withdrawReason: '' } : { cancelReason: '' },
    })
    const box = part(
      action,
      label,
      intentForm(
        button({
          label,
          kind: 'danger',
          type: 'submit',
          dataset: action === 'withdraw' ? { withdraw: '' } : { cancel: '' },
        }),
        [field({ label: required ? 'Reason (required)' : 'Reason (optional)', control: reason })],
        (fail) => {
          void desk
            .act(type, { reason: reason.value, version: view.version }, done, fail)
            .then(() => ctx.sync.store?.forgetDraft(id))
        }
      )
    )
    box.dataset.closeSection = ''
    parts.push(box)
  }
  if (view.canWithdraw) close('withdraw', 'Withdraw', 'Withdrawn', INSTANCE_WITHDRAWN)
  if (view.canCancel) close('cancel', 'Cancel', 'Cancelled', INSTANCE_CANCELLED)
  return parts
}

/** A holder returns the step to an earlier one with a comment (S11, WF-3). */
function sendBack(desk: Desk, view: InstanceView): HTMLElement {
  const to = h(
    'select',
    { name: 'to', dataset: { sendBackStep: '' } },
    view.previousSteps.map((key) => h('option', { value: key }, key))
  )
  const comment = h('textarea', {
    name: 'comment',
    required: true,
    rows: 2,
    dataset: { sendBackComment: '' },
  })
  const box = part(
    'send-back',
    'Send back',
    intentForm(
      button({ label: 'Send back', type: 'submit', icon: 'undo', dataset: { sendBack: '' } }),
      [
        field({ label: 'Send back to', control: to }),
        field({ label: 'Comment (required)', control: comment }),
      ],
      (fail) => {
        void desk.act(
          STEP_SENT_BACK,
          { to: to.value, comment: comment.value, version: view.version },
          'Sent back',
          fail
        )
      }
    )
  )
  box.dataset.sendBackSection = ''
  return box
}

/** The log of the submission (S15, VT-5, I4), with Undo at the action it names (S16). */
function log(desk: Desk, facts: Facts): HTMLElement {
  const { view, names } = facts
  const { ctx, id } = desk
  const now = ctx.now()
  const undoable =
    view.undoable !== undefined && view.undoable.until > now ? view.undoable : undefined
  const list = h('div')
  const status = h('p', { class: 'timeline-status', dataset: { timelineStatus: '' } })
  const undoCount = h(
    'span',
    { class: 'undo-count', hidden: true, dataset: { undoCount: '' } },
    '0'
  )
  const show = (entries: readonly TimelineEntry[]): void => {
    list.replaceChildren(
      timelineList({
        entries,
        now,
        names,
        control: (entry) =>
          undoable !== undefined && entry.seq === undoable.seq
            ? undoForm(desk, view, entry.seq)
            : undefined,
      })
    )
    undoCount.textContent = String(
      undoable !== undefined && entries.some((entry) => entry.seq === undoable.seq) ? 1 : 0
    )
  }
  if (facts.entriesRefused === undefined) show(facts.entries)
  else status.textContent = facts.entriesRefused
  // The toggle reads again with the flow's configuration changes when the
  // server lets this reader see them; a refusal leaves the list in place.
  const toggle = h('input', {
    type: 'checkbox',
    dataset: { timelineChanges: '' },
    onChange: () => {
      status.textContent = ''
      readInstanceTimeline(id, toggle.checked ? '1' : undefined, ctx.actor)
        .then(show)
        .catch((error: unknown) => {
          status.textContent = reasonOf(error)
        })
    },
  })
  return h(
    'section',
    { class: 'part timeline-section', dataset: { timelineSection: '' } },
    h(
      'div',
      { class: 'part-head' },
      h('h2', null, 'Timeline'),
      h('label', { class: 'timeline-toggle' }, toggle, 'Include configuration changes')
    ),
    undoCount,
    status,
    list
  )
}

/** Undo of one entry with a reason (S16, WF-5, D6). */
function undoForm(desk: Desk, view: InstanceView, eventId: number): HTMLElement {
  const reason = h('textarea', {
    name: 'undo-reason',
    required: true,
    rows: 1,
    dataset: { undoReason: '' },
  })
  const status = h('p', { class: 'status' })
  return h(
    'form',
    {
      class: 'undo-form',
      dataset: { undoForm: String(eventId) },
      onSubmit: (event) => event.preventDefault(),
    },
    field({ label: 'Reason for the undo', control: reason }),
    button({
      label: 'Undo',
      icon: 'undo',
      dataset: { undoAction: '' },
      onClick: () => {
        const why = reason.value.trim()
        if (why === '') {
          status.textContent = 'An undo needs a reason.'
          return
        }
        void desk.act(
          EVENT_UNDONE,
          { eventId, reason: why, version: view.version },
          'Undone',
          (error) => {
            status.textContent = reasonOf(error)
          }
        )
      },
    }),
    status
  )
}

/** The messages and what became of them (SE-1, A4); a flow owner sends one again. */
function messages(desk: Desk, facts: Facts): HTMLElement | null {
  const { view, mail, names } = facts
  if (mail.length === 0) return null
  const now = desk.ctx.now()
  return h(
    'section',
    { class: 'part', dataset: { mail: '' } },
    h('h2', null, 'Messages'),
    h(
      'ul',
      { class: 'mail' },
      mail.map((row) => {
        const words =
          row.status === 'sent' && row.sentAt !== undefined
            ? `sent ${dayLabel(row.sentAt, now)}`
            : row.status === 'failed'
              ? `failed after ${row.attempts} attempt${row.attempts === 1 ? '' : 's'}${row.lastError === undefined ? '' : `: ${row.lastError}`}`
              : row.status
        const state = h('span', { class: `mail-status mail-${row.status}` }, words)
        const resend = button({
          label: 'Send again',
          kind: 'quiet',
          dataset: { mailResend: '' },
          onClick: () => {
            resend.disabled = true
            void resendInstanceMail(desk.id, row.id)
              .then(() => desk.render('Message queued again'))
              .catch((error: unknown) => {
                resend.disabled = false
                state.textContent = reasonOf(error)
              })
          },
        })
        return h(
          'li',
          { dataset: { mailRow: row.id, mailStatus: row.status } },
          icon('mail'),
          h(
            'span',
            { class: 'mail-what' },
            `${mailLabel(row.effect)}${row.step === undefined ? '' : ` (${humanize(row.step)})`}`,
            row.to === undefined
              ? null
              : h('span', { class: 'muted' }, ` to ${nameOf(row.to, names)}`)
          ),
          state,
          view.canReassign ? resend : null
        )
      })
    )
  )
}
