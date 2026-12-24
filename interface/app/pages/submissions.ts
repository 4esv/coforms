// Issue #292, VT-7, A4, A9: where every submission stands. Across the forms it
// is a list; for one form it is a board with a column for each step, in that
// step's sheet colour. The URL holds the filters. The server decides the rows
// and the numbers, and this page shows them (../submissions.ts phrases them).
//
// The page keeps one tree and fills its parts again, so a live change moves a
// card and leaves the scroll position, the open filter and the focus alone.

import {
  exportInstancesUrl,
  type FlowBoard,
  type FlowPerformance,
  type FlowSummary,
  listFlows,
  listInstances,
  RequestRefused,
  readFlowBoard,
  readFlowPerformance,
  type Submission,
  type SubmissionList,
  type SubmissionStep,
} from '../../client/client.js'
import { newCommentsChip } from '../comments.js'
import { firstDay, shownOf, span } from '../performance.js'
import type { Scope } from '../realtime.js'
import { navigate, reload, rewrite } from '../router.js'
import {
  ageOf,
  bottleneckLine,
  dueOf,
  type Filters,
  filtersOf,
  hrefOf,
  isNarrowed,
  isOwnView,
  isWaiting,
  readViews,
  type SavedView,
  stateChips,
  stepName,
  totalsOf,
  viewName,
  waitsOn,
  withView,
} from '../submissions.js'
import {
  avatar,
  avatarStack,
  button,
  dialog,
  duration,
  empty,
  field,
  h,
  icon,
  linkButton,
  ply,
  serial,
  tabs,
  toast,
} from '../ui.js'
import { performanceView } from './performance.js'

/** The part of the shell's page context that this page needs. */
export interface SubmissionsContext {
  readonly host: HTMLElement
  readonly url: URL
  readonly actor: string
  readonly now: () => number
  /** Fires when the reader leaves the page. */
  readonly signal: AbortSignal
  readonly title: (text: string) => void
  readonly watch: (scope: Scope, onChanged?: () => void) => unknown
  readonly can: (scope: string, slug?: string) => boolean
}

const PAGE = 50
/** The most rows one read answers, and so the most cards the board holds. */
const MOST = 200
const DONE_SHOWN = 20
/** Changes that arrive together make one read. */
const SETTLE_MS = 250
/** A list over many forms has no realtime scope of its own, so it asks again. */
const ASK_MS = 20_000
const MINUTE_MS = 60_000

export async function render(ctx: SubmissionsContext): Promise<void> {
  const filters = filtersOf(ctx.url.searchParams)
  if (filters.flow !== undefined && filters.view === 'time') await overTime(ctx, filters.flow)
  else if (filters.flow !== undefined && filters.view === 'board') await board(ctx, filters.flow)
  else await list(ctx, filters)
}

/* ---- The list ----------------------------------------------------------- */

async function list(ctx: SubmissionsContext, first: Filters): Promise<void> {
  let filters = first
  let shown = PAGE
  let data: SubmissionList | undefined
  let flows: readonly FlowSummary[] = []

  const chips = h('nav', { class: 'sub-chips', aria: { label: 'State' } })
  const rows = h('ol', { class: 'sub-list' })
  const below = h('div', { class: 'sub-below' })
  const status = h('p', { class: 'muted small', role: 'status' })
  const notice = h('div', null)
  const heading = h('h1', null, 'Submissions')
  const views = h('div', { class: 'sub-views' })
  const viewAction = h('span', { class: 'sub-view' })
  const file = exportLink()
  const saved = h('nav', { class: 'sub-chips', aria: { label: 'Saved views' } })

  const choose = (next: Filters): void => {
    filters = next
    shown = PAGE
    rewrite(hrefOf(filters))
    paintHead()
    rows.setAttribute('aria-busy', 'true')
    void load()
  }

  const search = h('input', {
    type: 'search',
    placeholder: 'Name or number',
    value: filters.q ?? '',
    aria: { label: 'Find by the name of who sent it, or by its number' },
    dataset: { subSearch: '' },
  })
  let typing: ReturnType<typeof setTimeout> | undefined
  search.addEventListener('input', () => {
    clearTimeout(typing)
    typing = setTimeout(() => {
      const q = search.value.trim()
      const { q: _before, ...rest } = filters
      if (!ctx.signal.aborted) choose(q === '' ? rest : { ...rest, q })
    }, SETTLE_MS)
  })

  const who = h(
    'select',
    { aria: { label: 'Whose' }, dataset: { subWho: '' } },
    h('option', { value: '' }, 'Everyone'),
    h('option', { value: 'holder' }, 'Open with me'),
    h('option', { value: 'starter' }, 'Sent by me')
  )
  who.value = filters.who ?? ''
  who.addEventListener('change', () => {
    const { who: _before, ...rest } = filters
    choose(who.value === 'holder' || who.value === 'starter' ? { ...rest, who: who.value } : rest)
  })

  const flow = h('select', { aria: { label: 'Form' }, dataset: { subFlow: '' } })
  flow.addEventListener('change', () => {
    // A step belongs to one form.
    const { flow: _before, step: _step, ...rest } = filters
    // Another form is another page: it follows another realtime scope.
    navigate(hrefOf(flow.value === '' ? rest : { ...rest, flow: flow.value }))
  })

  /** The views this person saved in this browser. */
  const paintViews = (): void => {
    const here = hrefOf(filters)
    const kept = readSaved(ctx.actor)
    saved.hidden = kept.length === 0
    saved.replaceChildren(
      h('span', { class: 'muted small' }, 'Saved'),
      ...kept.map((view) =>
        h(
          'a',
          {
            class: 'sub-chip',
            href: view.href,
            aria: { current: view.href === here ? 'true' : undefined },
            dataset: { subSaved: view.name },
          },
          view.name
        )
      )
    )
    const actions = viewButton(kept, here)
    viewAction.replaceChildren(...actions)
    savedRow.hidden = kept.length + actions.length === 0
  }

  const keep = (next: readonly SavedView[]): void => {
    if (!writeSaved(ctx.actor, next)) {
      toast('This browser keeps no views. The address of the page still holds this one.')
    }
    paintViews()
  }

  /** Save the filters on show under a name, or forget the saved view on show. */
  const viewButton = (kept: readonly SavedView[], here: string): readonly HTMLElement[] => {
    const current = kept.find((view) => view.href === here)
    if (current !== undefined) {
      const undo = (): void => keep(withView(readSaved(ctx.actor), current))
      return [
        button({
          label: 'Forget this view',
          kind: 'quiet',
          dataset: { subForget: '' },
          onClick: () => {
            keep(kept.filter((view) => view !== current))
            toast(`Forgot ${current.name}`, { action: { label: 'Undo', run: undo } })
          },
        }),
      ]
    }
    if (!isOwnView(filters)) return []
    const save = async (): Promise<void> => {
      const title = filters.flow === undefined ? undefined : flow.selectedOptions[0]?.text
      const name = h('input', {
        type: 'text',
        value: viewName(filters, title),
        dataset: { subViewName: '' },
      })
      const answer = await dialog({
        title: 'Save this view',
        body: field({
          label: 'Name',
          control: name,
          hint: 'It shows above the list, for you, in this browser.',
        }),
        actions: [
          { label: 'Cancel', kind: 'quiet' },
          {
            label: 'Save',
            kind: 'primary',
            value: 'save',
            check: () => name.value.trim() !== '',
          },
        ],
      })
      if (answer !== 'save') return
      keep(withView(readSaved(ctx.actor), { name: name.value.trim(), href: here }))
    }
    return [
      button({
        label: 'Save this view',
        kind: 'quiet',
        dataset: { subSave: '' },
        onClick: () => void save(),
      }),
    ]
  }

  const paintHead = (): void => {
    const known = new Map(flows.map((entry) => [entry.slug, entry.title ?? entry.slug]))
    for (const item of data?.items ?? []) {
      if (!known.has(item.flowSlug)) known.set(item.flowSlug, item.flowTitle ?? item.flowSlug)
    }
    if (filters.flow !== undefined && !known.has(filters.flow))
      known.set(filters.flow, filters.flow)
    flow.replaceChildren(
      h('option', { value: '' }, 'All forms'),
      ...[...known]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([slug, title]) => h('option', { value: slug }, title))
    )
    flow.value = filters.flow ?? ''
    const title = filters.flow === undefined ? 'Submissions' : known.get(filters.flow)
    heading.textContent = title ?? 'Submissions'
    ctx.title(filters.flow === undefined ? 'Submissions' : `${title} submissions`)
    views.replaceChildren(...(filters.flow === undefined ? [] : [viewTabs(filters.flow, 'list')]))
    paintViews()
    if (data === undefined) return
    chips.replaceChildren(
      ...stateChips(data.counts, filters.state).map((chip) => {
        const next: Filters = { ...filters, state: chip.key }
        return h(
          'a',
          {
            class: `sub-chip${chip.key === 'overdue' && chip.count > 0 ? ' sub-late' : ''}`,
            href: hrefOf(next),
            aria: { current: chip.key === filters.state ? 'true' : undefined },
            dataset: { subState: chip.key },
            onClick: (event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return
              event.preventDefault()
              choose(next)
            },
          },
          chip.label,
          h('span', { class: 'sub-count' }, chip.count)
        )
      }),
      ...(filters.step === undefined
        ? []
        : [
            h(
              'button',
              {
                type: 'button',
                class: 'sub-chip',
                dataset: { subStep: filters.step },
                aria: { label: `At ${stepName(filters.step)}. Show every step` },
                onClick: () => {
                  const { step: _step, ...rest } = filters
                  choose(rest)
                },
              },
              `At ${stepName(filters.step)}`,
              icon('close')
            ),
          ])
    )
  }

  const paint = (): void => {
    if (data === undefined) return
    paintHead()
    const now = ctx.now()
    keepFocus(rows, () =>
      rows.replaceChildren(
        ...(data?.items ?? []).map((item) =>
          h('li', null, listRow(item, ctx, now, filters.flow !== undefined))
        )
      )
    )
    rows.removeAttribute('aria-busy')
    const { items, total } = data
    rows.hidden = items.length === 0
    status.textContent = total === 0 ? '' : countLine(items.length, total)
    file.hidden = total === 0
    file.href = exportInstancesUrl(
      filters.flow,
      filters.step,
      filters.state === 'all' ? undefined : filters.state,
      filters.who === 'holder' ? 'me' : undefined,
      filters.who === 'starter' ? 'me' : undefined,
      filters.q
    )
    below.replaceChildren(
      ...(total === 0
        ? [nothing(filters, data, choose, search)]
        : [
            status,
            h('p', { class: 'sub-keys muted small' }, 'j and k move, Enter opens, / finds'),
            ...(items.length < total
              ? [
                  button({
                    label: `Show ${Math.min(PAGE, total - items.length)} more`,
                    dataset: { subMore: '' },
                    onClick: () => void more(),
                  }),
                ]
              : []),
          ])
    )
  }

  const read = (limit: number, cursor?: string): Promise<SubmissionList> =>
    listInstances(
      filters.flow,
      filters.step,
      filters.state === 'all' ? undefined : filters.state,
      filters.who === 'holder' ? 'me' : undefined,
      filters.who === 'starter' ? 'me' : undefined,
      filters.q,
      undefined,
      limit,
      cursor
    )

  const loader = latest(ctx.signal)
  const load = (): Promise<void> =>
    loader(
      async () => {
        // A refresh reads again as many rows as the page shows.
        let next = await read(Math.min(shown, MOST))
        while (next.items.length < shown && next.nextCursor !== undefined) {
          const page = await read(Math.min(shown - next.items.length, MOST), next.nextCursor)
          next = { ...page, items: [...next.items, ...page.items] }
        }
        return next
      },
      (next) => {
        const same = JSON.stringify(next) === JSON.stringify(data)
        data = next
        notice.replaceChildren()
        recovered(ctx, body)
        if (!same || rows.hasAttribute('aria-busy')) paint()
      },
      (error) => {
        if (data === undefined) failed(ctx, body, error, load)
        else stale(notice, error, load)
        rows.removeAttribute('aria-busy')
      }
    )

  const more = async (): Promise<void> => {
    const before = data?.items.length ?? 0
    shown = before + PAGE
    await load()
    // The next row is where the reader goes on.
    rows.children[before]?.querySelector('a')?.focus()
  }

  const savedRow = h('div', { class: 'sub-saved', hidden: true }, saved, viewAction)
  const body = h(
    'div',
    { class: 'sub-body' },
    chips,
    h(
      'form',
      { class: 'sub-tools', onSubmit: (event) => event.preventDefault() },
      search,
      flow,
      who
    ),
    savedRow,
    notice,
    rows,
    below
  )
  ctx.host.append(h('header', { class: 'sub-head' }, heading, file, views), body)
  paintHead()
  rows.setAttribute('aria-busy', 'true')
  rows.append(...skeleton(6))

  follow(ctx, first.flow, () => void load().catch(() => undefined), paint)
  moveByKeys(ctx, rows, () => search.focus())
  await Promise.all([
    load(),
    listFlows()
      .then((all) => {
        flows = all
        if (!ctx.signal.aborted) paintHead()
      })
      // The filter then offers the forms that the rows name.
      .catch(() => undefined),
  ])
}

/** One submission as a line: one on a wide screen, three short ones on a phone. */
function listRow(
  item: Submission,
  ctx: SubmissionsContext,
  now: number,
  oneFlow: boolean
): HTMLAnchorElement {
  const due = isWaiting(item) ? dueOf(item, now) : undefined
  const waits = waitsOn(item, ctx.actor, ctx.can('task.reassign', item.flowSlug))
  const back =
    item.revisions === 0
      ? undefined
      : item.revisions === 1
        ? 'sent back once'
        : `sent back ${item.revisions} times`
  const from = [oneFlow ? undefined : item.starter.displayName, back].filter(
    (part) => part !== undefined
  )
  return h(
    'a',
    {
      class: 'sub-row',
      href: submissionHref(item),
      dataset: { submission: item.id, state: item.state },
    },
    serial(item.id),
    h(
      'span',
      { class: 'sub-title' },
      oneFlow ? item.starter.displayName : titleOf(item),
      ' ',
      newCommentsChip(item.newComments, true)
    ),
    h('span', { class: 'sub-from' }, from.join(', ')),
    h(
      'span',
      { class: 'sub-where' },
      route(item.steps, item.currentStep, isWaiting(item)),
      h('span', { class: 'sub-step' }, isWaiting(item) ? stepName(item.currentStep ?? '') : '')
    ),
    h(
      'span',
      { class: `sub-waits${item.unroutable ? ' sub-bad' : ''}` },
      waits === '' ? null : people(item),
      h('span', null, waits)
    ),
    h('span', { class: 'sub-age' }, ageOf(item, now)),
    h(
      'span',
      { class: `sub-due${item.overdue ? ' sub-bad' : ''}` },
      item.dueAt === undefined || due === undefined ? null : when(item.dueAt, due)
    )
  )
}

/** The list with no row: why, and what to do next (A4). */
function nothing(
  filters: Filters,
  data: SubmissionList,
  choose: (next: Filters) => void,
  search: HTMLInputElement
): HTMLElement {
  if (isNarrowed(filters)) {
    const { step: _step, who: _who, q: _q, ...rest } = filters
    return empty({
      title: 'No submission matches',
      body: 'Try another name, or look at everyone.',
      action: button({
        label: 'Clear the filters',
        onClick: () => {
          search.value = ''
          const who = document.querySelector<HTMLSelectElement>('[data-sub-who]')
          if (who !== null) who.value = ''
          choose(rest)
        },
      }),
      dataset: { subEmpty: 'filtered' },
    })
  }
  if (data.counts.all > 0) {
    return empty({
      title: filters.state === 'overdue' ? 'Nothing is overdue' : 'Nothing here right now',
      body: `${countLine(data.counts.all, data.counts.all)} in all.`,
      action: button({
        label: 'Show them all',
        onClick: () => choose({ ...filters, state: 'all' }),
      }),
      dataset: { subEmpty: 'state' },
    })
  }
  return empty({
    title: 'No submissions yet',
    body: 'You see a submission here when you send one, when it waits for you, or when you run its form.',
    action: linkButton({ label: 'Choose a form to fill in', href: '/' }),
    dataset: { subEmpty: 'none' },
  })
}

function countLine(shown: number, total: number): string {
  const noun = total === 1 ? 'submission' : 'submissions'
  return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`
}

/* ---- The board ---------------------------------------------------------- */

type BoardData = {
  readonly board: FlowBoard
  readonly open: SubmissionList
  readonly done: SubmissionList
}

async function board(ctx: SubmissionsContext, slug: string): Promise<void> {
  let data: BoardData | undefined
  const heading = h('h1', null, slug)
  const totals = h('p', { class: 'board-totals' })
  const held = h('p', { class: 'board-held', role: 'status' })
  const columns = h('div', {
    class: 'board',
    role: 'group',
    aria: { label: 'Steps' },
    // A scroller without a focusable part must take the focus itself.
    attributes: { tabindex: '0' },
  })
  const notice = h('div', null)
  const body = h('div', { class: 'sub-body' }, totals, held, notice, columns)
  const parts = new Map<string, Column>()

  const paint = (): void => {
    if (data === undefined) return
    const { board: read, open, done } = data
    const now = ctx.now()
    const title = read.title ?? slug
    heading.textContent = title
    ctx.title(`${title} board`)
    totals.replaceChildren(
      ...totalsOf(read).map((entry) =>
        h(
          'span',
          {
            class:
              entry.late === true ? 'sub-bad' : entry.extra === true ? 'board-extra' : undefined,
          },
          h('b', null, entry.value),
          ` ${entry.label}`
        )
      )
    )
    const line = bottleneckLine(read)
    held.hidden = line === undefined
    if (held.textContent !== (line ?? '')) held.textContent = line ?? ''
    if (open.total === 0 && done.total === 0) {
      columns.replaceChildren(
        empty({
          title: 'Nothing was sent through this form yet',
          body: 'Each step gets a column here, with what waits there and for how long.',
          action: linkButton({ label: 'Fill it in', href: `/?flow=${encodeURIComponent(slug)}` }),
          dataset: { subEmpty: 'none' },
        })
      )
      parts.clear()
      return
    }
    const wanted = new Set<string>()
    const place = (key: string, make: () => Column): Column => {
      wanted.add(key)
      const column = parts.get(key) ?? make()
      parts.set(key, column)
      return column
    }
    const order: HTMLElement[] = []
    for (const step of read.steps) {
      // A form that is back with its starter is a private draft, so its column
      // would always read as empty (VT-4).
      if (step.form) continue
      const column = place(`step:${step.key}`, () => newColumn(ply(step.index - 1), step.key))
      const here = open.items.filter((item) => item.currentStep === step.key)
      column.name.textContent = stepName(step.key)
      column.count.textContent = String(step.waiting)
      column.facts.replaceChildren(
        ...(read.bottleneck?.step !== step.key
          ? []
          : [h('b', null, read.bottleneck.reason === 'overdue' ? 'Most overdue' : 'Slowest step')]),
        ...facts([
          step.retired ? 'Not in the newest version' : undefined,
          step.medianMs === undefined ? undefined : `Typically ${span(step.medianMs)}`,
          step.oldestSince === undefined ? undefined : `Oldest ${duration(now - step.oldestSince)}`,
        ]),
        ...(step.overdue === 0 ? [] : [h('span', { class: 'sub-bad' }, `${step.overdue} overdue`)])
      )
      fill(column, here, ctx, now, 'Nothing waits here')
      const rest = step.waiting - here.length
      column.foot.replaceChildren(
        ...(rest <= 0
          ? []
          : [
              h(
                'a',
                { href: hrefOf({ flow: slug, view: 'list', state: 'waiting', step: step.key }) },
                `Show all ${step.waiting} in the list`
              ),
            ])
      )
      order.push(column.element)
    }
    const last = place('done', () => newColumn('board-done', 'done'))
    last.name.textContent = 'Done'
    last.count.textContent = String(read.totals.done)
    last.facts.replaceChildren(
      ...facts([`${read.totals.doneThisWeek} in the last 7 days`]),
      ...(read.totals.rejected === 0
        ? []
        : [
            h(
              'a',
              { href: hrefOf({ flow: slug, view: 'list', state: 'rejected' }) },
              `${read.totals.rejected} rejected`
            ),
          ])
    )
    fill(last, done.items, ctx, now, 'Nothing is done yet')
    last.foot.replaceChildren(
      ...(done.total <= done.items.length
        ? []
        : [
            h(
              'a',
              { href: hrefOf({ flow: slug, view: 'list', state: 'done' }) },
              `Show all ${done.total} in the list`
            ),
          ])
    )
    order.push(last.element)
    for (const [key, column] of parts) {
      if (wanted.has(key)) continue
      column.element.remove()
      parts.delete(key)
    }
    // Moving an element resets its scroll position, so only a changed order moves any.
    const current = [...columns.children]
    if (current.length !== order.length || order.some((element, at) => element !== current[at])) {
      columns.replaceChildren(...order)
    }
  }

  const loader = latest(ctx.signal)
  const load = (): Promise<void> =>
    loader(
      async () => {
        const [read, open, done] = await Promise.all([
          readFlowBoard(slug),
          listInstances(
            slug,
            undefined,
            'waiting',
            undefined,
            undefined,
            undefined,
            undefined,
            MOST
          ),
          listInstances(
            slug,
            undefined,
            'done',
            undefined,
            undefined,
            undefined,
            undefined,
            DONE_SHOWN
          ),
        ])
        return { board: read, open, done }
      },
      (next) => {
        data = next
        notice.replaceChildren()
        recovered(ctx, body)
        paint()
      },
      (error) => {
        if (data === undefined) failed(ctx, body, error, load)
        else stale(notice, error, load)
      }
    )

  ctx.title('Board')
  const file = exportLink()
  file.href = exportInstancesUrl(slug)
  file.hidden = false
  ctx.host.append(h('header', { class: 'sub-head' }, heading, file, viewTabs(slug, 'board')), body)
  held.hidden = true
  columns.append(
    ...[1, 2, 3].map((index) =>
      h(
        'div',
        { class: `board-column ${ply(index)}` },
        h('div', { class: 'board-top' }),
        skeletonBlock()
      )
    )
  )
  columns.setAttribute('aria-busy', 'true')
  follow(ctx, slug, () => void load().catch(() => undefined), paint)
  moveByKeys(ctx, columns)
  await load()
  columns.removeAttribute('aria-busy')
}

/** The parts of one column that a change fills again; the elements stay. */
type Column = {
  readonly element: HTMLElement
  readonly name: HTMLElement
  readonly count: HTMLElement
  readonly facts: HTMLElement
  readonly cards: HTMLElement
  readonly foot: HTMLElement
}

function newColumn(tint: string, key: string): Column {
  const name = h('h2', { id: `column-${key}` })
  const count = h('span', { class: 'board-number' })
  const factLine = h('p', { class: 'board-facts' })
  const cards = h('ol', { class: 'board-cards' })
  const foot = h('p', { class: 'board-foot small' })
  const element = h(
    'section',
    {
      class: `board-column ${tint}`,
      dataset: { column: key },
      aria: { labelledby: `column-${key}` },
    },
    h('div', { class: 'board-top' }, name, count, factLine),
    cards,
    foot
  )
  return { element, name, count, facts: factLine, cards, foot }
}

function facts(lines: readonly (string | undefined)[]): readonly HTMLElement[] {
  return lines.flatMap((line) => (line === undefined ? [] : [h('span', null, line)]))
}

function fill(
  column: Column,
  items: readonly Submission[],
  ctx: SubmissionsContext,
  now: number,
  none: string
): void {
  keepFocus(column.cards, () =>
    column.cards.replaceChildren(
      ...(items.length === 0
        ? [h('li', { class: 'board-none' }, none)]
        : items.map((item) => h('li', null, card(item, ctx, now))))
    )
  )
}

/** One submission on the board. The column already says the step. */
function card(item: Submission, ctx: SubmissionsContext, now: number): HTMLAnchorElement {
  const due = isWaiting(item) ? dueOf(item, now) : undefined
  return h(
    'a',
    {
      class: 'board-card',
      href: submissionHref(item),
      dataset: { submission: item.id, state: item.state },
    },
    serial(item.id),
    h('span', { class: 'board-age' }, ageOf(item, now)),
    h('span', { class: 'board-from' }, item.starter.displayName),
    isWaiting(item)
      ? h(
          'span',
          { class: `board-waits${item.unroutable ? ' sub-bad' : ''}` },
          people(item),
          h('span', null, waitsOn(item, ctx.actor, ctx.can('task.reassign', item.flowSlug)))
        )
      : null,
    item.dueAt === undefined || due === undefined
      ? null
      : h('span', { class: `board-due${item.overdue ? ' sub-bad' : ''}` }, when(item.dueAt, due))
  )
}

/* ---- Over time (VT-9) ---------------------------------------------------- */

async function overTime(ctx: SubmissionsContext, slug: string): Promise<void> {
  let shown = shownOf(ctx.url.searchParams)
  let data: FlowPerformance | undefined
  const heading = h('h1', null, slug)
  const notice = h('div', null)
  const loader = latest(ctx.signal)
  const load = (): Promise<void> =>
    loader(
      () => readFlowPerformance(slug, firstDay(shown.period, ctx.now()), undefined, shown.version),
      (next) => {
        const same = JSON.stringify(next) === JSON.stringify(data)
        data = next
        notice.replaceChildren()
        recovered(ctx, body)
        view.element.removeAttribute('aria-busy')
        const title = next.title ?? slug
        heading.textContent = title
        ctx.title(`${title} over time`)
        if (!same) view.paint(next, ctx.now())
      },
      (error) => {
        if (data === undefined) failed(ctx, body, error, load)
        else stale(notice, error, load)
        view.element.removeAttribute('aria-busy')
      }
    )
  const view = performanceView({
    slug,
    shown: () => shown,
    choose: (next) => {
      shown = next
      const url = new URLSearchParams({ submissions: '1', flow: slug, view: 'time' })
      if (next.period !== '12') url.set('period', next.period)
      if (next.version !== undefined) url.set('version', String(next.version))
      rewrite(`/?${url}`)
      view.element.setAttribute('aria-busy', 'true')
      void load()
    },
  })
  const body = h('div', { class: 'sub-body' }, notice, view.element)
  ctx.title('Over time')
  ctx.host.append(
    h('header', { class: 'sub-head' }, heading, view.file, viewTabs(slug, 'time')),
    body
  )
  view.element.setAttribute('aria-busy', 'true')
  follow(
    ctx,
    slug,
    () => void load().catch(() => undefined),
    () => undefined
  )
  await load()
}

/* ---- Shared parts ------------------------------------------------------- */

const VIEWS = [
  { view: 'board', label: 'Board' },
  { view: 'list', label: 'List' },
  { view: 'time', label: 'Over time' },
] as const

/** The numbers on show as a file. It stands beside the title on every view. */
function exportLink(): HTMLAnchorElement {
  return h(
    'a',
    { class: 'btn btn-quiet sub-file', download: '', hidden: true, dataset: { subExport: '' } },
    'Export CSV'
  )
}

function viewTabs(slug: string, current: Filters['view']): HTMLElement {
  return tabs(
    VIEWS.map(({ view, label }) => ({
      key: view,
      label,
      href: hrefOf({ flow: slug, view, state: 'waiting' }),
      dataset: { subView: view },
    })),
    current
  )
}

/** The route as a row of small sheets, in the colours of the steps. */
function route(
  steps: readonly SubmissionStep[],
  current: string | undefined,
  open: boolean
): HTMLElement {
  const at = steps.findIndex((step) => step.key === current)
  const label = open
    ? `Step ${at + 1} of ${steps.length}: ${stepName(current ?? '')}`
    : `${steps.filter((step) => step.state === 'completed').length} of ${steps.length} steps completed`
  return h(
    'span',
    { class: 'route', role: 'img', title: label, aria: { label } },
    steps.map((step, index) =>
      h('i', {
        class: ply(index),
        dataset: { state: open && index === at ? 'current' : step.state },
      })
    )
  )
}

function people(item: Submission): HTMLElement | null {
  if (item.holder !== undefined) return avatar(item.holder)
  return item.assignees.length === 0 ? null : avatarStack(item.assignees, 3)
}

function when(at: number, text: string): HTMLElement {
  const date = new Date(at)
  return h('time', { dateTime: date.toISOString(), title: date.toLocaleString() }, text)
}

function titleOf(item: Submission): string {
  return item.flowTitle ?? item.flowSlug
}

function submissionHref(item: Submission): string {
  return `/?${new URLSearchParams({ flow: item.flowSlug, instance: item.id })}`
}

function skeleton(count: number): readonly HTMLElement[] {
  return Array.from({ length: count }, () =>
    h('li', { class: 'sub-row sub-blank', aria: { hidden: 'true' } }, h('i'), h('i'), h('i'))
  )
}

function skeletonBlock(): HTMLElement {
  return h('ol', { class: 'board-cards', aria: { hidden: 'true' } }, skeleton(3))
}

/** Fill a list again and give the focus back to the submission that had it. */
function keepFocus(host: HTMLElement, fillAgain: () => void): void {
  const active = document.activeElement
  const id =
    active instanceof HTMLElement && host.contains(active) ? active.dataset.submission : undefined
  const top = host.scrollTop
  fillAgain()
  if (host.scrollTop !== top) host.scrollTop = top
  if (id === undefined) return
  for (const link of host.querySelectorAll<HTMLElement>('[data-submission]')) {
    if (link.dataset.submission === id) link.focus({ preventScroll: true })
  }
}

/** Where one person's saved views are. A demo browser holds several people. */
const viewsKey = (actor: string): string => `coforms.views.${actor}`

function readSaved(actor: string): readonly SavedView[] {
  try {
    return readViews(localStorage.getItem(viewsKey(actor)))
  } catch {
    // A browser that keeps nothing has no saved views.
    return []
  }
}

function writeSaved(actor: string, views: readonly SavedView[]): boolean {
  try {
    localStorage.setItem(viewsKey(actor), JSON.stringify(views))
    return true
  } catch {
    return false
  }
}

/** j and k move between the submissions, Enter opens the link that has the focus, / finds. */
function moveByKeys(ctx: SubmissionsContext, host: HTMLElement, find?: () => void): void {
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      const from = event.target instanceof HTMLElement ? event.target : undefined
      if (from?.closest('input, select, textarea, dialog, [role="menu"]') != null) return
      if (event.key === '/' && find !== undefined) {
        event.preventDefault()
        find()
        return
      }
      const step = event.key === 'j' ? 1 : event.key === 'k' ? -1 : 0
      if (step === 0) return
      const links = [...host.querySelectorAll<HTMLElement>('a[data-submission]')]
      const at = links.indexOf(document.activeElement as HTMLElement)
      const next = links[at === -1 ? (step === 1 ? 0 : links.length - 1) : at + step]
      if (next === undefined) return
      event.preventDefault()
      next.focus()
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    },
    { signal: ctx.signal }
  )
}

/** Run reads so that only the newest one paints, and none after the reader left. */
function latest(
  signal: AbortSignal
): <T>(
  read: () => Promise<T>,
  done: (value: T) => void,
  refused: (error: unknown) => void
) => Promise<void> {
  let turn = 0
  return async (read, done, refused) => {
    turn += 1
    const mine = turn
    try {
      const value = await read()
      if (mine === turn && !signal.aborted) done(value)
    } catch (error) {
      if (mine === turn && !signal.aborted) refused(error)
    }
  }
}

/**
 * Read again when something moved, and tick the ages. One form has a realtime
 * scope; a list over many asks again while the page is in view.
 */
function follow(
  ctx: SubmissionsContext,
  slug: string | undefined,
  read: () => void,
  tick: () => void
): void {
  let settle: ReturnType<typeof setTimeout> | undefined
  const soon = (): void => {
    clearTimeout(settle)
    settle = setTimeout(() => {
      if (!ctx.signal.aborted) read()
    }, SETTLE_MS)
  }
  if (slug !== undefined) ctx.watch({ flow: slug }, soon)
  const ask = setInterval(
    () => {
      if (document.visibilityState !== 'hidden') read()
    },
    slug === undefined ? ASK_MS : MINUTE_MS
  )
  const ages = setInterval(tick, MINUTE_MS)
  const back = (): void => {
    if (document.visibilityState !== 'hidden') soon()
  }
  document.addEventListener('visibilitychange', back)
  ctx.signal.addEventListener('abort', () => {
    clearTimeout(settle)
    clearInterval(ask)
    clearInterval(ages)
    document.removeEventListener('visibilitychange', back)
  })
}

/** Put the page back in place of the error that stood for it. */
function recovered(ctx: SubmissionsContext, body: HTMLElement): void {
  ctx.host.querySelector('[data-sub-error]')?.replaceWith(body)
}

/** The page could not load at all: why, and what to do next (A4). */
function failed(
  ctx: SubmissionsContext,
  body: HTMLElement,
  error: unknown,
  again: () => Promise<void>
): void {
  const refused = error instanceof RequestRefused
  // The shell takes an ended session to the sign-in page.
  if (refused && error.status === 401) throw error
  const missing = refused && error.status === 404
  const message = empty({
    title: missing
      ? 'This form is not published'
      : refused
        ? 'You cannot see the submissions of this form'
        : 'The submissions did not load',
    body: missing
      ? 'It takes submissions once someone publishes it.'
      : refused
        ? error.error
        : 'The server did not answer. Check the connection, then try again.',
    action: refused
      ? linkButton({ label: 'Show all submissions', href: '/?submissions=1' })
      : button({ label: 'Try again', kind: 'primary', onClick: () => void again() }),
    dataset: { subError: refused ? String(error.status) : 'unreachable' },
  })
  const place = ctx.host.querySelector('[data-sub-error]') ?? body
  place.replaceWith(message)
}

/** A refresh failed: what shows is from before, and says so (A4). */
function stale(host: HTMLElement, error: unknown, again: () => Promise<void>): void {
  const refused = error instanceof RequestRefused
  const ended = refused && error.status === 401
  host.replaceChildren(
    h(
      'p',
      { class: 'sub-stale', role: 'status', dataset: { subStale: '' } },
      ended
        ? 'You are signed out. This is from before.'
        : refused
          ? `This is from before: ${error.error}`
          : 'The server does not answer. This is what it last said.',
      ended
        ? button({ label: 'Sign in again', kind: 'quiet', onClick: () => reload() })
        : button({ label: 'Try again', kind: 'quiet', onClick: () => void again() })
    )
  )
}
