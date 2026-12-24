// Issue #224, #260, #264, #290, #294, RT-2, DF-3, S02, S03, S04, A4: the
// builder page. The builder has the full width; the sharing panel and the
// difference between two versions stand below it.

import { mountBuilder } from '../builder.js'
import { mountDiff } from '../diff.js'
import { mountSharing } from '../sharing.js'
import type { PageContext } from '../shell.js'
import { slugOf } from '../shell.js'

export async function render(ctx: PageContext): Promise<void> {
  const { host, actor, clock, ids, signal } = ctx
  const slug = slugOf(ctx.url)
  host.classList.add('wide')
  ctx.title(slug)
  await mountBuilder({
    root: host,
    slug,
    actor,
    clock,
    ids,
    signal,
    people: ctx.people,
    connect: (handlers) =>
      ctx.watch({ flow: slug }, handlers.onChanged, handlers.onPresence, handlers),
  })
  if (signal.aborted) return
  const names = await ctx.names()
  await mountSharing({ root: host, slug, actor, clock, ids, names })
  await mountDiff({ root: host, slug, names })
}
