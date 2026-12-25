// Issue #246, #252, #269, #290, S15, VT-6, I4, I8, I10, AS-5, SE-2: what
// happened across every form, the tasks that reached nobody, and the email
// templates. Each tab shows only where a grant of the session could open it,
// and the server authorizes the read again.

import {
  listMailTemplates,
  listUnroutable,
  type MailTemplate,
  readTimeline,
  type TimelineEntry,
  type TimelineKind,
  type UnroutableItem,
} from '../../client/client.js'
import {
  daysOf,
  doerOf,
  type FeedLine,
  type FeedNames,
  foldedSentence,
  type Part,
  sentenceOf,
  whoIs,
} from '../activity.js'
import { humanize, lateWords, reasonOf } from '../format.js'
import { rowLink } from '../parts.js'
import { rewrite } from '../router.js'
import { readTitles } from '../rows.js'
import type { PageContext } from '../shell.js'
import { withAgent } from '../timeline.js'
import {
  avatar,
  button,
  type Child,
  empty,
  h,
  linkButton,
  relativeTime,
  serial,
  tabs,
} from '../ui.js'

type Can = PageContext['can']

const items = [
  {
    key: 'changes',
    label: 'Changes',
    href: '/?changes=1',
    show: (can: Can) => can('instance.timeline') || can('org.grants'),
  },
  {
    key: 'queue',
    label: 'Reaches nobody',
    href: '/?queue=1',
    show: (can: Can) => can('task.reassign') || can('org.grants'),
  },
  {
    key: 'templates',
    label: 'Emails',
    href: '/?templates=1',
    show: (can: Can) => can('org.grants'),
  },
] as const

/** Whether the session may open any part of the page. */
export function visible(can: Can): boolean {
  return items[0].show(can)
}

export async function render(ctx: PageContext): Promise<void> {
  const current = items.find((item) => ctx.url.searchParams.get(item.key) === '1')?.key ?? 'changes'
  ctx.title('Activity')
  ctx.host.append(
    h('h1', null, 'Activity'),
    tabs(
      items
        .filter((item) => item.key === current || item.show(ctx.can))
        .map((item) => ({
          key: item.key,
          label: item.label,
          href: item.href,
          dataset: { [item.key]: '' },
        })),
      current
    )
  )
  if (current === 'queue') await renderUnroutable(ctx)
  else if (current === 'templates') await renderTemplates(ctx)
  else await renderChanges(ctx)
}

const PAGE = 60
/** A page of folded entries may show little, so one press reads on until this many lines show. */
const LINES = 12
const KINDS = [
  { key: undefined, label: 'Everything' },
  { key: 'submissions', label: 'Submissions' },
  { key: 'forms', label: 'Forms' },
  { key: 'people', label: 'People and access' },
] as const satisfies readonly { readonly key: TimelineKind | undefined; readonly label: string }[]

/**
 * The change feed (S15, VT-6, I4): newest first, by day, in sentences. The URL
 * holds the form, the kind and whether the event types show.
 */
async function renderChanges(ctx: PageContext): Promise<void> {
  const { searchParams } = ctx.url
  const [names, titles] = await Promise.all([ctx.names(), readTitles()])
  const all = ctx.can('org.grants')
  const forms = new Map([...titles].map(([slug, flow]) => [slug, flow.title ?? slug]))
  const choices = [...forms]
    .filter(([slug]) => all || ctx.can('instance.timeline', slug))
    .sort((one, other) => one[1].localeCompare(other[1]))
  if (!all && choices.length === 0) {
    ctx.host.append(
      empty({
        title: 'You run no form',
        body: 'Whoever runs a form sees here what happens to it. Your own submissions tell their story on their pages.',
        action: linkButton({ label: 'Show my submissions', href: '/?submissions=1&who=starter' }),
        dataset: { changesRefused: '' },
      })
    )
    return
  }
  // A flow owner reads one form at a time; the whole feed is an administrator's (I8).
  let flow = searchParams.get('flow') ?? (all ? undefined : choices[0]?.[0])
  let kind = KINDS.find((entry) => entry.key === searchParams.get('kind'))?.key
  let type = searchParams.get('type') ?? undefined
  let raw = searchParams.get('raw') === '1'
  let entries: readonly TimelineEntry[] = []
  let ended = false
  let turn = 0

  const status = h('p', { class: 'status', role: 'status' })
  const list = h('div', { class: 'feed' })
  const below = h('div', { class: 'feed-below' })
  const kinds = h('nav', { class: 'sub-chips', aria: { label: 'Kind' } })
  const rawFilter = h('div', { class: 'feed-raw' })

  const form = h(
    'select',
    { aria: { label: 'Form' }, dataset: { changeFlow: '' } },
    all ? h('option', { value: '' }, 'All forms') : null,
    choices.map(([slug, title]) => h('option', { value: slug }, title)),
    // A form that the reader may not open can still be in the address.
    flow === undefined || choices.some(([slug]) => slug === flow)
      ? null
      : h('option', { value: flow }, forms.get(flow) ?? flow)
  )
  form.value = flow ?? ''
  form.addEventListener('change', () => {
    flow = form.value === '' ? undefined : form.value
    again()
  })

  const paint = (): void => {
    const words: FeedNames = { people: names, forms }
    kinds.replaceChildren(
      ...KINDS.map((entry) =>
        h(
          'button',
          {
            type: 'button',
            class: 'sub-chip',
            aria: { pressed: kind === entry.key ? 'true' : 'false' },
            dataset: { changeKind: entry.key ?? 'all' },
            onClick: () => {
              kind = entry.key
              again()
            },
          },
          entry.label
        )
      )
    )
    rawFilter.replaceChildren(
      button({
        label: raw ? 'Hide types' : 'Event types',
        kind: 'quiet',
        dataset: { changeRaw: '' },
        onClick: () => {
          raw = !raw
          if (raw || type === undefined) {
            address()
            paint()
          } else {
            type = undefined
            again()
          }
        },
      }),
      ...(raw ? [typeFilter()] : [])
    )
    const days = daysOf(entries, ctx.now())
    list.replaceChildren(
      ...(entries.length === 0
        ? ended
          ? [
              empty({
                title: 'Nothing here',
                body: 'Nothing of this kind has happened yet.',
                dataset: { timelineEmpty: '' },
              }),
            ]
          : []
        : days.map((day) =>
            h(
              'section',
              { class: 'feed-day' },
              h('h2', null, day.label),
              h(
                'ol',
                { class: 'timeline', dataset: { timeline: '' } },
                day.lines.map((line) => feedLine(line, words, raw))
              )
            )
          ))
    )
    below.replaceChildren(
      ...(ended || entries.length === 0
        ? []
        : [
            button({
              label: 'Show earlier',
              dataset: { changeMore: '' },
              onClick: () => void load(),
            }),
          ])
    )
  }

  /** The versioned event type, for a developer who looks for one (VT-6). */
  const typeFilter = (): HTMLElement => {
    const control = h('input', {
      type: 'search',
      value: type ?? '',
      placeholder: 'step.completed@1',
      autocomplete: 'off',
      aria: { label: 'Event type' },
      attributes: { list: 'event-types' },
      dataset: { changeType: '' },
    })
    control.addEventListener('change', () => {
      type = control.value.trim() === '' ? undefined : control.value.trim()
      again()
    })
    return h(
      'span',
      null,
      control,
      h(
        'datalist',
        { id: 'event-types' },
        [...new Set(entries.map((entry) => entry.type))]
          .sort()
          .map((name) => h('option', { value: name }))
      )
    )
  }

  const address = (): void => {
    const params = new URLSearchParams({ changes: '1' })
    if (flow !== undefined) params.set('flow', flow)
    if (kind !== undefined) params.set('kind', kind)
    if (type !== undefined) params.set('type', type)
    if (raw) params.set('raw', '1')
    rewrite(`/?${params}`)
  }

  const again = (): void => {
    address()
    entries = []
    ended = false
    paint()
    void load()
  }

  /** Read on from the last entry that shows, until enough new lines stand below it. */
  const load = async (): Promise<void> => {
    turn += 1
    const mine = turn
    status.textContent = ''
    list.setAttribute('aria-busy', 'true')
    const lines = (): number =>
      daysOf(entries, ctx.now()).reduce((sum, day) => sum + day.lines.length, 0)
    const wanted = lines() + LINES
    try {
      while (!ended && lines() < wanted) {
        const page = await readTimeline(flow, type, kind, 'desc', entries.at(-1)?.seq, PAGE)
        if (mine !== turn || ctx.signal.aborted) return
        entries = [...entries, ...page]
        ended = page.length < PAGE
      }
    } catch (error: unknown) {
      if (mine !== turn) return
      status.textContent = reasonOf(error)
    }
    list.removeAttribute('aria-busy')
    paint()
  }

  ctx.host.append(
    kinds,
    h('div', { class: 'feed-tools change-filters' }, form, rawFilter),
    status,
    list,
    below
  )
  paint()
  await load()
}

/** One line of the feed. A line that folds several opens to each of them. */
function feedLine(line: FeedLine, names: FeedNames, raw: boolean): HTMLElement {
  const [first] = line.entries
  if (first === undefined || line.entries.length === 1) {
    return first === undefined ? h('li') : feedEntry(first, names, raw)
  }
  const { actor, parts } = foldedSentence(line, names)
  return h(
    'li',
    { class: 'timeline-entry', dataset: { timelineFold: String(line.entries.length) } },
    mark(actor, names),
    h(
      'details',
      { class: 'timeline-body' },
      h('summary', null, sentence(actor, parts, names)),
      h(
        'ol',
        { class: 'timeline' },
        line.entries.map((entry) => feedEntry(entry, names, raw))
      )
    ),
    clockTime(first.at)
  )
}

function feedEntry(entry: TimelineEntry, given: FeedNames, raw: boolean): HTMLElement {
  const names = { ...given, people: { ...given.people, ...entry.names } }
  const doer = doerOf(entry)
  const quotes = [...new Set([entry.comment, entry.reason])].filter((text) => text !== undefined)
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
    mark(doer, names),
    h(
      'div',
      { class: 'timeline-body' },
      h(
        'p',
        null,
        sentence(doer, sentenceOf(entry, names), names, entry.agent),
        entry.undone === true ? h('span', { class: 'muted' }, ' (undone)') : null,
        entry.receivedAt === undefined
          ? null
          : h(
              'span',
              { class: 'muted', dataset: { timelineReceived: '' } },
              ` (${lateWords(entry)})`
            )
      ),
      quotes.map((text) => h('p', { class: 'timeline-comment quote' }, text)),
      raw ? h('code', { class: 'muted small' }, `${entry.type} #${entry.seq}`) : null
    ),
    clockTime(entry.at)
  )
}

/** The person beside a line; what nobody did by hand has an empty mark. */
function mark(id: string | undefined, names: FeedNames): HTMLElement {
  return id === undefined
    ? h('span', { class: 'avatar avatar-none', aria: { hidden: 'true' } })
    : avatar({ id, displayName: whoIs(id, names) })
}

function sentence(
  actor: string | undefined,
  parts: readonly Part[],
  names: FeedNames,
  agent?: TimelineEntry['agent']
): readonly Child[] {
  return [
    actor === undefined
      ? null
      : h('strong', { class: 'timeline-actor' }, `${withAgent(whoIs(actor, names), agent)} `),
    h(
      'span',
      { class: 'timeline-type' },
      parts.map((part) =>
        typeof part === 'string' ? part : h('a', { href: part.href }, part.text)
      )
    ),
  ]
}

function clockTime(at: number): HTMLElement {
  const date = new Date(at)
  return h(
    'time',
    { class: 'timeline-at', dateTime: date.toISOString(), title: date.toLocaleString() },
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  )
}

/** The tasks whose targets resolved to nobody (I10, AS-5). */
async function renderUnroutable(ctx: PageContext): Promise<void> {
  let tasks: readonly UnroutableItem[]
  try {
    tasks = await listUnroutable()
  } catch (error: unknown) {
    ctx.host.append(
      h('p', { class: 'status', dataset: { unroutableRefused: '' } }, reasonOf(error))
    )
    return
  }
  const titles = await readTitles()
  ctx.host.append(
    h(
      'ul',
      { class: 'rows unroutable', dataset: { unroutableList: '' } },
      tasks.length === 0
        ? h(
            'li',
            null,
            empty({
              title: 'Every open task has somebody',
              body: 'A task whose step finds no person waits here until you reassign it.',
            })
          )
        : tasks.map((item) =>
            h(
              'li',
              { dataset: { unroutableItem: item.instanceId } },
              rowLink(
                {
                  href: `/?flow=${encodeURIComponent(item.flowSlug)}&instance=${encodeURIComponent(item.instanceId)}`,
                },
                h(
                  'span',
                  { class: 'row-main' },
                  h(
                    'span',
                    { class: 'row-title' },
                    h('strong', null, titles.get(item.flowSlug)?.title ?? item.flowSlug),
                    serial(item.instanceId)
                  ),
                  h(
                    'span',
                    { class: 'row-facts' },
                    `Its ${humanize(item.step)} step reaches nobody, or too few people. Sent there ${relativeTime(item.lastActivityAt, ctx.now())}.`
                  ),
                  h('span', { class: 'row-facts' }, 'Open it to choose who takes it.')
                )
              )
            )
          )
    )
  )
}

/** Each email with its variables and a preview the server rendered from a sample (SE-2). */
async function renderTemplates(ctx: PageContext): Promise<void> {
  let templates: readonly MailTemplate[]
  try {
    templates = await listMailTemplates()
  } catch (error: unknown) {
    ctx.host.append(h('p', { class: 'status', dataset: { templatesRefused: '' } }, reasonOf(error)))
    return
  }
  ctx.host.append(
    h(
      'p',
      { class: 'muted' },
      'What CoForms writes, shown with made-up facts. No message holds an answer from a form.'
    ),
    ...templates.map((template) =>
      h(
        'section',
        { class: 'template', dataset: { template: template.effect } },
        h('h2', null, template.label),
        h(
          'div',
          { class: 'template-mail' },
          h(
            'p',
            { class: 'template-subject', dataset: { templateSubject: '' } },
            template.preview.subject
          ),
          h('pre', { dataset: { templateText: '' } }, template.preview.text)
        ),
        h(
          'p',
          { class: 'template-variables small muted' },
          'Variables: ',
          h('code', null, template.variables.join(', '))
        )
      )
    )
  )
}
