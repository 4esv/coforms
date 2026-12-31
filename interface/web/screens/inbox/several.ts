import type { InboxTab } from '../../data/inbox.js'
import { to } from '../../lib/addresses.js'
import type { PageAct } from '../../ui/page.js'

/** Several at once are decided in the list, which can select them (VT-13); the inbox leads there. */
export const severalOf = (tab: InboxTab, waiting: number | undefined): readonly PageAct[] =>
  tab === 'assigned' && (waiting ?? 0) > 1
    ? [{ label: 'Select several', href: to.requests({ view: 'assigned' }), mark: 'data-several' }]
    : []
