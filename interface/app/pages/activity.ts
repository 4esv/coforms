// Issue #246, #252, #269, #290, S15, VT-6, I4, I8, I10, AS-5, SE-2: what
// happened across every form, the tasks that reached nobody, and the email
// templates. Each tab shows only where a grant of the session could open it,
// and the server authorizes the read again.

import {
  listMailTemplates,
  listUnroutable,
  type MailTemplate,
  readTimeline,
  type UnroutableItem,
} from '../../client/client.js'
import { humanize, reasonOf } from '../format.js'
import { rowLink } from '../parts.js'
import { readTitles } from '../rows.js'
import type { PageContext } from '../shell.js'
import { timelineList } from '../timeline.js'
import { button, empty, field, h, relativeTime, serial, tabs } from '../ui.js'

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
    label: 'Unroutable',
    href: '/?queue=1',
    show: (can: Can) => can('task.reassign') || can('org.grants'),
  },
  {
    key: 'templates',
    label: 'Email templates',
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

/** The change feed (S15, VT-6, I4): the log in one order, by form and by type. */
async function renderChanges(ctx: PageContext): Promise<void> {
  const flow = h('input', {
    type: 'text',
    name: 'flow',
    value: ctx.url.searchParams.get('flow') ?? '',
    autocomplete: 'off',
    dataset: { changeFlow: '' },
  })
  const type = h('input', {
    type: 'text',
    name: 'type',
    autocomplete: 'off',
    placeholder: 'step.completed@1',
    dataset: { changeType: '' },
  })
  const status = h('p', { class: 'status', role: 'status' })
  const list = h('div')
  const names = await ctx.names()
  const text = (control: HTMLInputElement): string | undefined =>
    control.value.trim() === '' ? undefined : control.value.trim()
  const load = async (): Promise<void> => {
    status.textContent = ''
    try {
      const entries = await readTimeline(text(flow), text(type), ctx.actor)
      list.replaceChildren(timelineList({ entries, now: ctx.now(), names, flows: true }))
    } catch (error: unknown) {
      list.replaceChildren()
      status.textContent = reasonOf(error)
    }
  }
  ctx.host.append(
    h(
      'form',
      {
        class: 'inline-form change-filters',
        onSubmit: (event) => {
          event.preventDefault()
          void load()
        },
      },
      field({ label: 'Form address', control: flow }),
      field({ label: 'Event type', control: type }),
      button({ label: 'Filter', type: 'submit', dataset: { changeFilter: '' } })
    ),
    status,
    list
  )
  await load()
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
              body: 'A task that reaches nobody waits here until you reassign it.',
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
                    `${humanize(item.step)} reaches nobody since ${relativeTime(item.lastActivityAt, ctx.now())}`
                  )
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
    ...templates.map((template) =>
      h(
        'section',
        { class: 'template', dataset: { template: template.effect } },
        h('h2', null, template.label),
        h('p', { dataset: { templateSubject: '' } }, `Subject: ${template.preview.subject}`),
        h('pre', { dataset: { templateText: '' } }, template.preview.text),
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
