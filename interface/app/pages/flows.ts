// Issue #224, #290: the forms the reader may use. Each shows its title, its
// route as a strip of sheets, and what the reader may do with it.

import { type FlowSummary, readDraft, readFlow } from '../../client/client.js'
import { type RouteStep, routeOf } from '../format.js'
import { pageHead, routeStrip } from '../parts.js'
import { readTitles } from '../rows.js'
import type { PageContext } from '../shell.js'
import { chip, empty, h, linkButton } from '../ui.js'

/** The route of the published form, or of its draft for a person who edits it. */
async function readRoute(
  flow: FlowSummary,
  editable: boolean,
  names: Readonly<Record<string, string>>
): Promise<readonly RouteStep[]> {
  try {
    if (flow.publishedVersion !== undefined) {
      return routeOf((await readFlow(flow.slug)).definition, names)
    }
    return editable ? routeOf((await readDraft(flow.slug)).definition, names) : []
  } catch {
    return []
  }
}

export async function render(ctx: PageContext): Promise<void> {
  ctx.title('Forms')
  const [titles, names] = await Promise.all([readTitles(), ctx.names()])
  const flows = [...titles.values()].sort((a, b) =>
    (a.title ?? a.slug).localeCompare(b.title ?? b.slug)
  )
  const mayBuild = ctx.can('flow.build')
  const create = mayBuild
    ? linkButton({
        label: 'New form',
        href: '/?new=1',
        icon: 'plus',
        kind: 'primary',
        dataset: { newFlow: '' },
      })
    : null
  ctx.host.append(pageHead('Forms', create))
  if (flows.length === 0) {
    ctx.host.append(
      empty({
        title: 'No form is open to you yet',
        body: mayBuild
          ? 'Make one, publish it, and choose who may start it.'
          : 'A form shows here when someone lets you start it.',
      })
    )
    return
  }
  const cards = await Promise.all(
    flows.map(async (flow) => {
      const editable = ctx.can('flow.build', flow.slug) || ctx.can('flow.edit', flow.slug)
      const route = await readRoute(flow, editable, names)
      const published = flow.publishedVersion !== undefined
      const behind = published && flow.draftVersion > (flow.publishedVersion ?? 0)
      const address = encodeURIComponent(flow.slug)
      return h(
        'li',
        { class: 'flow', dataset: { flow: flow.slug } },
        h(
          'div',
          { class: 'flow-head' },
          h('h2', null, flow.title ?? flow.slug),
          published ? null : chip('Not published', 'warn'),
          editable && behind ? chip('Unpublished changes', 'plain') : null
        ),
        route.length === 0 ? null : routeStrip(route),
        h(
          'div',
          { class: 'flow-actions' },
          published
            ? linkButton({ label: 'Start', href: `/?flow=${address}`, kind: 'primary' })
            : null,
          editable
            ? linkButton({
                label: 'Open builder',
                href: `/?flow=${address}&builder=1`,
                icon: 'edit',
              })
            : null,
          h('code', { class: 'muted flow-slug' }, flow.slug)
        )
      )
    })
  )
  ctx.host.append(h('ul', { class: 'flows' }, cards))
}
