// Issue #106, #228, #244, #246, #260, #290, FM-3, FM-4, FM-7, VT-1 to VT-5,
// AS-2, AS-3, AS-7, WF-3, WF-4, WF-5, S09 to S16, OU-1, SE-1: one submission.
// The route is a carbon set: one sheet per step, in order, with who acted,
// when and what came of it. The open sheet holds the form and the decision.
// The parts of the page are in ../submission/.
//
// The engine's read decides what shows and who may act; this page renders it,
// posts the intents a person chose, and reads again (A9, I5).

import {
  appendOperation,
  type InstanceView,
  type MailRow,
  type Operation,
  RequestRefused,
  readFlow,
  readInstance,
  readInstanceMail,
  readInstanceTimeline,
  type TimelineEntry,
} from '../../client/client.js'
import { talkOn } from '../comments.js'
import { showRefusal } from '../controls.js'
import { type FieldWords, fieldWords, type RouteStep, reasonOf, routeOf } from '../format.js'
import { when } from '../parts.js'
import { presenceLine, showPresence } from '../presence.js'
import { readRows, readTitles } from '../rows.js'
import { type PageContext, slugOf } from '../shell.js'
import { standingOf } from '../standing.js'
import { headActions } from '../submission/actions.js'
import { after } from '../submission/after.js'
import type { Desk, Facts, Work } from '../submission/desk.js'
import { log, messages } from '../submission/history.js'
import { endingOf } from '../submission/outcomes.js'
import { reboundNotice } from '../submission/rebound.js'
import { answersSheet, carbonSet, notesCount } from '../submission/sheets.js'
import { actorName } from '../timeline.js'
import { avatar, button, chip, h, linkButton, relativeTime, serial, serialOf } from '../ui.js'

const INSTANCE_SUBMITTED = 'instance.submitted@1'
const INSTANCE_UNDONE = 'instance.undone@1'

/** How long a notification outlives the reads that follow its action. */
const FLASH_MS = 8000

/** What the page says about the action before a paint. */
interface Flash {
  readonly said: (view: InstanceView | undefined) => string
  readonly onward: boolean
}

export async function render(ctx: PageContext): Promise<void> {
  const slug = slugOf(ctx.url)
  const id = ctx.url.searchParams.get('instance') ?? ''
  const { host, actor } = ctx
  host.classList.add('submission')
  const talk = talkOn(ctx, id)
  const titles = ctx.session === undefined ? undefined : readTitles()
  // The published form gives the route and the labels of the fields that this
  // step does not show; a reader who may not open it reads the keys as words.
  const form = readFlow(slug)
    .then(async (flow) => ({
      route: routeOf(flow.definition, await ctx.names()),
      fields: fieldWords(flow.definition) as FieldWords,
    }))
    .catch(() => ({ route: [] as readonly RouteStep[], fields: new Map() as FieldWords }))
  // The newest paint wins (#260, RT-1): an action reads again while the change
  // it made also reaches the page over the channel.
  let token = 0
  let held: (Flash & { readonly until: number }) | undefined
  let carried: Work | undefined
  let latest: Facts | undefined
  let busy: Promise<unknown> = Promise.resolve()

  const paint = async (flash?: Flash): Promise<void> => {
    token += 1
    const mine = token
    if (flash !== undefined) held = { ...flash, until: performance.now() + FLASH_MS }
    const notice = held !== undefined && performance.now() < held.until ? held : undefined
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
        ...(notice === undefined ? [] : noticeOf(desk, undefined, notice)),
        h('div', { class: 'submission-head' }, serial(id), h('h1', null, title)),
        h(
          'p',
          { class: 'status', dataset: { notReadable: '' } },
          notice === undefined
            ? `You can no longer read this submission: ${reasonOf(error)}`
            : 'It is out of your hands now, so you can no longer read it.'
        ),
        linkButton({ label: 'Go to Home', href: '/', icon: 'home' })
      )
      return
    }
    const draft = view.status.state === 'draft'
    let entriesRefused: string | undefined
    const [entries, mail, rows, people, title, published] = await Promise.all([
      readInstanceTimeline(id, undefined, actor).catch((error: unknown) => {
        entriesRefused = reasonOf(error)
        return [] as readonly TimelineEntry[]
      }),
      readInstanceMail(id).catch(() => [] as readonly MailRow[]),
      ctx.session === undefined || draft ? undefined : readRows({ q: id, limit: 1 }),
      ctx.people(),
      titles?.then((all) => all.get(slug)?.title),
      form,
    ])
    const row = rows?.find((entry) => entry.id === id)
    const named: Record<string, string> = {}
    for (const person of [row?.starter, row?.holder, ...(row?.assignees ?? [])]) {
      if (person !== undefined) named[person.id] = person.displayName
    }
    const names = await ctx.names({ ...named, ...view.names })
    if (gone()) return
    const fields = new Map(published.fields)
    for (const { key, label, control } of view.fields) {
      if (label !== undefined) fields.set(key, { label, control })
    }
    const facts: Facts = {
      view: { ...view, names },
      names,
      entries,
      entriesRefused,
      mail,
      row,
      people,
      route: published.route,
      fields,
    }
    latest = facts
    const heading = title ?? row?.flowTitle ?? slug
    ctx.title(`No. ${serialOf(id)} ${heading}`)
    // What the reader wrote and no server has yet moves to the new sheet, as
    // long as it is the same step (A4, RT-3).
    const work = desk.work?.() ?? carried
    desk.work = undefined
    carried = work?.step === view.status.currentStep ? work : undefined
    const open = new Map(
      [...host.querySelectorAll<HTMLDetailsElement>('details[data-part]')].map((part) => [
        part.dataset.part,
        part.open,
      ])
    )
    host.replaceChildren(...page(desk, facts, heading, notice))
    talk.place(view, names)
    for (const part of host.querySelectorAll<HTMLDetailsElement>('details[data-part]')) {
      part.open = open.get(part.dataset.part) ?? part.open
    }
    // Who else looks at this submission (RT-2), and the changes that reach it
    // (RT-1): a change made elsewhere reads again once no control of the page
    // has the focus, so typing is never clobbered (A4).
    const channel = talk.watch(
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
    work: undefined,
    carried: () => carried,
    settled: () => busy.then(() => latest),
    render: (text) => paint(text === undefined ? undefined : { said: () => text, onward: false }),
    act: async ({ intents, said, fail, onward, opens }) => {
      const free = opens === true ? 'button:not([disabled], [data-open])' : 'button:not([disabled])'
      const controls = [...host.querySelectorAll<HTMLButtonElement>(free)]
      for (const control of controls) control.disabled = true
      let settle = (): void => undefined
      busy = new Promise<void>((done) => {
        settle = done
      })
      try {
        return await post()
      } finally {
        settle()
        // The conversation outlives the paint, and so do its buttons (VT-8).
        for (const control of controls) control.disabled = false
      }

      async function post(): Promise<boolean> {
        try {
          for (const { type, payload } of intents) {
            const operation: Operation = {
              id: ctx.ids(),
              type,
              at: ctx.clock(),
              actor,
              payload: { instanceId: id, ...payload },
            }
            await appendOperation(operation)
          }
        } catch (error: unknown) {
          // A stale or refused action that names no field reads again: the page
          // shows the state the log now holds (I5, FM-4). A field error stays
          // beside the control the engine named.
          if (
            error instanceof RequestRefused &&
            error.status === 409 &&
            error.errors.length === 0
          ) {
            await paint({ said: () => reasonOf(error), onward: false })
            return true
          }
          fail(error)
          return false
        }
        desk.work = undefined
        carried = undefined
        await paint({ said, onward: onward === true })
        // The decision stood at the end of a long sheet; what came of it stands
        // at the top.
        if (onward === true) globalThis.scrollTo?.({ top: 0 })
        return true
      }
    },
  }
  await paint()
}

/**
 * Run now when no control of the page has the focus and no signature waits to
 * be sent, else after that (A4, RT-3, FM-8).
 */
function whenIdle(host: HTMLElement, run: () => void): void {
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    host.contains(active) &&
    active.matches('input, textarea, select')
  ) {
    active.addEventListener('focusout', () => whenIdle(host, run), { once: true })
    return
  }
  const signature = host.querySelector('[data-unsent]')
  if (signature !== null) {
    signature.addEventListener('unsent', () => run(), { once: true })
    return
  }
  run()
}

/** The announcement of an action, for a screen reader, and the notification that shows it. */
function noticeOf(desk: Desk, view: InstanceView | undefined, flash: Flash): HTMLElement[] {
  const text = flash.said(view)
  return [h('p', { class: 'status sr-only' }, text), after(desk, view, text, flash.onward)]
}

/**
 * The page, from the top: what just happened, the head, the set, a slot for
 * what people say about it, and the history beside or below.
 */
function page(
  desk: Desk,
  facts: Facts,
  title: string,
  flash: Flash | undefined
): readonly HTMLElement[] {
  const { view } = facts
  const parts: (HTMLElement | null)[] = [
    ...(flash === undefined ? [] : noticeOf(desk, view, flash)),
    head(desk, facts, title),
    view.status.currentStep === undefined ? closed(desk, facts) : null,
    ...reboundNotice(view),
    h(
      'div',
      { class: 'desk desk-aside' },
      h(
        'div',
        { class: 'desk-main' },
        carbonSet(desk, facts),
        answersSheet(desk, facts),
        // What people say about the submission stands under the sheets (VT-8).
        h('div', { class: 'desk-slot', dataset: { slot: 'under-sheets' } })
      ),
      h('aside', { class: 'desk-more' }, log(desk, facts), messages(desk, facts))
    ),
  ]
  return parts.filter((part) => part !== null)
}

/** The number, where it stands, what else can be done, the title and who sent it. */
function head(desk: Desk, facts: Facts, title: string): HTMLElement {
  const { view, names, entries, row } = facts
  const { ctx, id } = desk
  const now = ctx.now()
  const started = entries.find((entry) => entry.type === 'instance.started@1')
  const starter = row?.starter?.id ?? started?.actor
  const sent = entries.findLast((entry) => entry.type === INSTANCE_SUBMITTED)
  const at = row?.submittedAt ?? sent?.at ?? started?.at
  const standing = standingOf(view, {
    actor: ctx.actor,
    now,
    ...(row?.assignees === undefined ? {} : { assignees: row.assignees }),
    ...(row?.assigneeCount === undefined ? {} : { assigneeCount: row.assigneeCount }),
  })
  return h(
    'div',
    { class: 'submission-head' },
    h(
      'div',
      { class: 'submission-id' },
      serial(id),
      standing.stamp === undefined
        ? chip(standing.label, standing.tone)
        : h(
            'p',
            {
              class: `stamp stamp-${standing.tone}`,
              dataset: { done: '', stamp: standing.key, ended: endingOf(view)?.result },
            },
            standing.stamp
          ),
      headActions(desk, facts)
    ),
    h('h1', null, title),
    h(
      'p',
      { class: 'instance-status', dataset: { statusLine: '', standing: standing.key } },
      standing.sentence,
      standing.place === undefined ? null : [' ', h('span', { class: 'muted' }, standing.place)]
    ),
    standing.reason === undefined
      ? null
      : h('p', { class: 'quote', dataset: { endedComment: '' } }, standing.reason),
    starter === undefined
      ? null
      : h(
          'p',
          { class: 'submission-by small' },
          avatar({ id: starter, displayName: actorName(starter, names) }),
          h('span', null, starter === ctx.actor ? 'You' : actorName(starter, names)),
          at === undefined
            ? null
            : when(at, `${sent === undefined ? 'started' : 'sent'} this ${relativeTime(at, now)}`)
        ),
    presenceLine(),
    notesCount(view)
  )
}

/** What closed it before its end, who, why, and Undo for the closer (S13, WF-4, WF-5). */
function closed(desk: Desk, facts: Facts): HTMLElement | null {
  const { view, names } = facts
  if (view.withdrawal === undefined) return null
  const cancelled = view.withdrawal === 'cancelled'
  const status = h('p', { class: 'status' })
  const undoable =
    view.closedBy === desk.ctx.actor &&
    view.undoUntil !== undefined &&
    view.undoUntil > desk.ctx.now()
  return h(
    'section',
    { class: 'close', dataset: { close: '', withdrawal: cancelled ? 'cancelled' : 'withdrawn' } },
    h('h2', null, cancelled ? 'Cancelled' : 'Withdrawn'),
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
            void desk.act({
              intents: [{ type: INSTANCE_UNDONE, payload: { version: view.version } }],
              said: () => 'Undone',
              fail: (error) => showRefusal(status, status, error),
            })
          },
        })
      : null,
    status
  )
}
