// Issue #224, #260, #264, #290, RT-2, DF-3, S02, S03, S04, A4: the builder
// page. The builder has the full width; who else is here, the sharing panel
// and the difference between two versions frame it.

import { mountBuilder } from '../builder.js'
import { mountDiff } from '../diff.js'
import { presenceLine, showPresence } from '../presence.js'
import { mountSharing } from '../sharing.js'
import type { PageContext } from '../shell.js'
import { slugOf } from '../shell.js'
import { h } from '../ui.js'

export async function render(ctx: PageContext): Promise<void> {
  const { host, actor, clock, ids } = ctx
  const slug = slugOf(ctx.url)
  host.classList.add('wide')
  ctx.title(slug)
  const builder = await mountBuilder({ root: host, slug, actor, clock, ids })
  if (ctx.signal.aborted) return
  // A change of the flow on the server refreshes the builder when it holds no
  // unsaved edit, and is announced, not applied over the person's edits, when
  // it does (DF-3, A4).
  const presence = presenceLine()
  const notice = h('p', { class: 'status', hidden: true, dataset: { flowChanged: '' } })
  host.prepend(notice, presence)
  const channel = ctx.watch(
    { flow: slug },
    (change) => {
      if (!change.eventType.startsWith('config.')) return
      const announce = (state: string, text: string): void => {
        notice.hidden = false
        notice.dataset.flowChanged = state
        notice.textContent = text
      }
      if (builder.dirty()) {
        announce(
          'unsaved',
          'This flow changed on the server. Save or discard your edits to see the newest draft.'
        )
        return
      }
      void builder.refresh().then((refreshed) => {
        if (!refreshed) return
        announce(
          'refreshed',
          'This flow changed on the server. The builder shows the newest draft.'
        )
      })
    },
    (people) => showPresence(presence, people, actor)
  )
  host.addEventListener('focusin', (event) => {
    const target = event.target
    if (target instanceof HTMLElement) {
      channel.presence(target.getAttribute('name') ?? target.dataset.field ?? undefined)
    }
  })
  channel.presence()
  await mountSharing({ root: host, slug, actor, clock, ids })
  await mountDiff({ root: host, slug })
}
