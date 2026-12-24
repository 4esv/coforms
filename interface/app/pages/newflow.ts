// Issue #224, #290, #294, DF-1: create a form, from blank or from a starting
// shape. The page itself is the builder's (builder/create.ts).

import { renderCreate, slugOf } from '../builder.js'
import { navigate } from '../router.js'
import type { PageContext } from '../shell.js'

/** An address from a title: "Leave request (EU)" is "leave-request-eu". */
export const slugFrom = (title: string): string => slugOf(title)

export async function render(ctx: PageContext): Promise<void> {
  getStarted(ctx, true)
}

/** The create form, or the first page of an empty organization. */
export function getStarted(ctx: PageContext, creating: boolean): void {
  ctx.title(creating ? 'Create a flow' : 'Build your first flow')
  renderCreate({ root: ctx.host, first: !creating, open: navigate })
}
