// Issue #290, VT-1, VT-2, S14, AS-2: Home. First what needs the reader now,
// then what they started and how far it is, then their drafts. `/?inbox=1`
// keeps the three inbox tabs, one list at a time.

import { type InboxItem, readInbox } from '../../client/client.js'
import { newCommentsChip } from '../comments.js'
import { exactTime, humanize, nameOf, namesOr, relativeDue, shortDate } from '../format.js'
import { pageHead, progress, rowLink, section, stepTag } from '../parts.js'
import { reload } from '../router.js'
import { type Row, type RowStep, readRows, readSteps, readTitles, stepsUntil } from '../rows.js'
import type { PageContext } from '../shell.js'
import { type Child, duration, empty, h, linkButton, relativeTime, serial, tabs } from '../ui.js'
import { getStarted } from './newflow.js'

/** The three inbox tabs, in the order the page shows them (VT-1). */
const inboxTabs = [
  { key: 'my', label: 'My tasks' },
  { key: 'available', label: 'Available' },
  { key: 'started', label: 'Started by me' },
] as const

type Tab = (typeof inboxTabs)[number]['key']

/** The tab the URL names, or `my` for an absent or unknown value (VT-1). */
function tabOf(value: string | null): Tab {
  return value === 'available' || value === 'started' ? value : 'my'
}

/** What a row shows that the inbox item does not carry. */
interface Facts {
  readonly title: (slug: string) => string
  readonly steps: (item: InboxItem) => readonly RowStep[]
  readonly row: (id: string) => Row | undefined
  readonly names: Readonly<Record<string, string>>
  /** The drafts that a step sent back to the reader (WF-3). */
  readonly returned: ReadonlySet<string>
}

async function factsFor(ctx: PageContext, items: readonly InboxItem[]): Promise<Facts> {
  const open = items.some((item) => item.state !== 'draft')
  const held = items.some((item) => item.state === 'draft')
  const [titles, rows, drafts, names] = await Promise.all([
    readTitles(),
    open ? readRows({ state: 'waiting', limit: 200 }) : undefined,
    held ? readRows({ state: 'draft', limit: 200 }) : undefined,
    ctx.names(),
  ])
  const byId = new Map((rows ?? []).map((row) => [row.id, row]))
  const known = await readSteps(
    items.filter((item) => !byId.has(item.instanceId)).map((item) => item.flowSlug)
  )
  return {
    names,
    returned: new Set(
      (drafts ?? []).filter((row) => (row.revisions ?? 0) > 0).map((row) => row.id)
    ),
    row: (id) => byId.get(id),
    title: (slug) =>
      titles.get(slug)?.title ??
      [...byId.values()].find((row) => row.flowSlug === slug)?.flowTitle ??
      slug,
    steps: (item) =>
      byId.get(item.instanceId)?.steps ??
      stepsUntil(known.get(item.flowSlug) ?? [], item.step, item.state),
  }
}

/** One open task or one started submission (VT-1, VT-2). */
function itemRow(ctx: PageContext, facts: Facts, item: InboxItem, tab: Tab): HTMLElement {
  const now = ctx.now()
  const row = facts.row(item.instanceId)
  const steps = facts.steps(item)
  const at = steps.findIndex((step) => step.key === item.step)
  const names = { ...facts.names, ...item.names }
  const draft = item.state === 'draft'
  const since = row?.stepSince ?? item.lastActivityAt
  const mine = item.holder === ctx.actor
  const facing: Child[] = []
  if (row?.starter !== undefined && tab !== 'started') {
    facing.push(h('span', null, `From ${row.starter.displayName}`))
  }
  if (draft) {
    facing.push(
      h('span', null, facts.returned.has(item.instanceId) ? 'Sent back to you' : 'Not sent yet'),
      since === undefined ? null : h('span', null, `Edited ${relativeTime(since, now)}`)
    )
  } else {
    // A task that nobody holds needs no words: it is in this list because the
    // reader may take it.
    const who =
      item.holder === undefined
        ? tab === 'started'
          ? waitingFor(row)
          : undefined
        : mine
          ? 'You claimed it'
          : `With ${row?.holder?.displayName ?? nameOf(item.holder, names)}`
    if (who !== undefined) facing.push(h('span', { class: 'state' }, who))
    if (since !== undefined && item.dueAt === undefined) {
      facing.push(
        h(
          'time',
          { class: 'activity', dateTime: new Date(since).toISOString(), title: exactTime(since) },
          `Here for ${duration(now - since)}`
        )
      )
    }
  }
  if (item.dueAt !== undefined) {
    facing.push(
      h(
        'time',
        {
          class: `due${item.dueAt < now ? ' late' : ''}`,
          dataset: { inboxDue: '' },
          dateTime: new Date(item.dueAt).toISOString(),
          title: exactTime(item.dueAt),
        },
        capital(relativeDue(item.dueAt, now))
      )
    )
  }
  facing.push(newCommentsChip(item.newComments))
  return h(
    'li',
    null,
    rowLink(
      {
        href: `/?flow=${encodeURIComponent(item.flowSlug)}&instance=${encodeURIComponent(item.instanceId)}`,
        dataset: { inboxInstance: item.instanceId, inboxState: item.state },
      },
      h(
        'span',
        { class: 'row-main' },
        h(
          'span',
          { class: 'row-title' },
          h('strong', null, facts.title(item.flowSlug)),
          serial(item.instanceId)
        ),
        h('span', { class: 'row-facts' }, facing)
      ),
      h(
        'span',
        { class: 'row-side' },
        draft ? null : stepTag(item.step, at),
        tab === 'started' && !draft ? progress(steps) : null
      )
    )
  )
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Who a submission of the reader waits for, when the list names them. */
function waitingFor(row: Row | undefined): string {
  const people = row?.assignees ?? []
  if (people.length === 0) return 'Not opened yet'
  const more = Math.max(0, (row?.assigneeCount ?? people.length) - people.length)
  return `With ${namesOr(people, '', more)}`
}

const list = (rows: readonly HTMLElement[]): HTMLElement => h('ul', { class: 'rows' }, rows)

/** One inbox tab; the empty state names it, so a blank list is never ambiguous (VT-1). */
async function renderTab(ctx: PageContext, tab: Tab): Promise<void> {
  ctx.title('Inbox')
  const items = await readInbox(tab)
  const facts = await factsFor(ctx, items)
  const label = inboxTabs.find((entry) => entry.key === tab)?.label ?? tab
  ctx.host.append(
    pageHead('Inbox'),
    tabs(
      inboxTabs.map((entry) => ({
        ...entry,
        href: `/?inbox=1&tab=${entry.key}`,
        dataset: { inboxTab: entry.key },
      })),
      tab
    ),
    items.length === 0
      ? empty({ title: `Nothing in ${label}.`, dataset: { inboxEmpty: tab } })
      : list(items.map((item) => itemRow(ctx, facts, item, tab)))
  )
}

/** A finished or closed submission the reader started. */
function endedRow(ctx: PageContext, row: Row): HTMLElement {
  const at = row.doneAt ?? row.submittedAt
  const words: Readonly<Record<string, string>> = {
    done: 'Done',
    withdrawn: 'Withdrawn',
    cancelled: 'Cancelled',
  }
  return h(
    'li',
    null,
    rowLink(
      {
        href: `/?flow=${encodeURIComponent(row.flowSlug)}&instance=${encodeURIComponent(row.id)}`,
        dataset: { startedInstance: row.id },
      },
      h(
        'span',
        { class: 'row-main' },
        h(
          'span',
          { class: 'row-title' },
          h('strong', null, row.flowTitle ?? row.flowSlug),
          serial(row.id)
        ),
        h(
          'span',
          { class: 'row-facts' },
          `${words[row.state] ?? row.state}${at === undefined ? '' : ` ${shortDate(at, ctx.now())}`}`
        )
      ),
      h('span', { class: 'row-side' }, progress(row.steps))
    )
  )
}

/**
 * Nothing waits for the reader: say how the things they sent are doing, which
 * is the next question, and name the one that has waited longest.
 */
function caughtUp(ctx: PageContext, facts: Facts, open: readonly InboxItem[]): HTMLElement {
  const now = ctx.now()
  const since = (item: InboxItem): number =>
    facts.row(item.instanceId)?.stepSince ?? item.lastActivityAt ?? now
  const [oldest] = [...open].sort((a, b) => since(a) - since(b))
  if (oldest === undefined) {
    return empty({
      title: 'You are up to date',
      body: 'A form shows here as soon as it needs something from you.',
    })
  }
  const others = open.length === 1 ? 'One thing you sent is' : `${open.length} things you sent are`
  return empty({
    title: 'You are up to date',
    body: `${others} with other people. Your ${facts.title(oldest.flowSlug).toLowerCase()} has waited the longest: ${duration(now - since(oldest))} at ${humanize(oldest.step)}.`,
    action: linkButton({
      label: 'See where it is',
      href: `/?flow=${encodeURIComponent(oldest.flowSlug)}&instance=${encodeURIComponent(oldest.instanceId)}`,
    }),
  })
}

/** The items that wait for the reader, each one once; their own drafts are not among them (VT-1). */
function tasksOf(items: readonly InboxItem[], drafts: ReadonlySet<string>): readonly InboxItem[] {
  const byId = new Map<string, InboxItem>()
  for (const item of items) {
    if (!drafts.has(item.instanceId) && !byId.has(item.instanceId)) byId.set(item.instanceId, item)
  }
  return [...byId.values()]
}

const draftsOf = (items: readonly InboxItem[]): ReadonlySet<string> =>
  new Set(items.filter((item) => item.state === 'draft').map((item) => item.instanceId))

/** How many things "Needs you" lists: the tasks, and the drafts that came back. */
export async function countNeedsYou(): Promise<number> {
  const [held, claimable, started] = await Promise.all([
    readInbox('my'),
    readInbox('available'),
    readInbox('started'),
  ])
  const drafts = draftsOf(started)
  const rows = drafts.size === 0 ? [] : await readRows({ state: 'draft', limit: 200 })
  const back = (rows ?? []).filter((row) => drafts.has(row.id) && (row.revisions ?? 0) > 0)
  return tasksOf([...held, ...claimable], drafts).length + back.length
}

export async function render(ctx: PageContext): Promise<void> {
  if (ctx.url.searchParams.get('inbox') === '1') {
    await renderTab(ctx, tabOf(ctx.url.searchParams.get('tab')))
    return
  }
  ctx.title('Home')
  const [held, claimable, started, ended] = await Promise.all([
    readInbox('my'),
    readInbox('available'),
    readInbox('started'),
    readRows({ starter: 'me', sort: 'submitted', limit: 20 }),
  ])
  const facts = await factsFor(ctx, [...held, ...claimable, ...started])
  const back = started.filter((item) => facts.returned.has(item.instanceId))
  const drafts = started.filter((item) => item.state === 'draft' && !back.includes(item))
  const open = started.filter((item) => item.state !== 'draft')
  // The inbox lists the draft of a starter as a task of theirs too (VT-1).
  const tasks = [...tasksOf([...held, ...claimable], draftsOf(started))].sort(
    (a, b) =>
      (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
      (a.lastActivityAt ?? 0) - (b.lastActivityAt ?? 0)
  )
  const finished = (ended ?? []).filter(
    (row) => row.state === 'done' || row.state === 'withdrawn' || row.state === 'cancelled'
  )
  const quiet = tasks.length + started.length + finished.length === 0
  if (quiet && ctx.can('flow.build') && (await readTitles()).size === 0) {
    getStarted(ctx, false)
    return
  }
  const forms = linkButton({ label: 'Open Forms', href: '/?forms=1', icon: 'forms' })
  const parts: Child[] = [
    pageHead(
      'Home',
      linkButton({ label: 'Start a form', href: '/?forms=1', icon: 'plus', kind: 'primary' })
    ),
    section(
      'Needs you',
      tasks.length + back.length === 0
        ? caughtUp(ctx, facts, open)
        : list([...back, ...tasks].map((item) => itemRow(ctx, facts, item, 'my')))
    ),
    section(
      'Started by you',
      open.length + finished.length === 0
        ? empty({ title: 'You have not sent a form yet', action: forms })
        : list([
            ...open.map((item) => itemRow(ctx, facts, item, 'started')),
            ...finished.slice(0, 5).map((row) => endedRow(ctx, row)),
          ])
    ),
  ]
  if (drafts.length > 0) {
    parts.push(section('Drafts', list(drafts.map((item) => itemRow(ctx, facts, item, 'started')))))
  }
  ctx.host.append(...(parts as Node[]))
  // The shell follows the inbox and reads Home again (VT-1). A phone that slept
  // may have missed it, so Home also reads when the reader comes back.
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') reload()
    },
    { signal: ctx.signal }
  )
}
