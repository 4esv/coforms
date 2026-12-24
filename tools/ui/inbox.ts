import type { Page } from 'playwright'
import { SHOWS } from './parts.js'
import { requestScreen } from './request.js'

// SCREENS.md, VT-1, ADR 0025: the inbox, a list of what waits with the request
// beside it. The request is the same view as on its own page, so `request`
// here is the object of that screen.

export type InboxTab = 'assigned' | 'unclaimed' | 'returned' | 'others'

export function inboxScreen(page: Page, origin: string) {
  const list = page.locator('[data-inbox-list]')
  const row = (id: string) => list.locator(`[data-row="${id}"]`)
  return {
    page,
    row,
    request: requestScreen(page, origin),
    open: async (query = '') => {
      await page.goto(`${origin}/inbox${query}`)
      await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: SHOWS })
    },
    tab: (key: InboxTab) => page.locator(`[data-tab-value="${key}"]:visible`).first().click(),
    ids: () =>
      list
        .locator('[data-row]')
        .evaluateAll((all) => all.map((one) => one.getAttribute('data-row') ?? '')),
    /** The headings between the rows: overdue, today, and so on. */
    groups: () =>
      list
        .locator('[data-group]')
        .evaluateAll((all) => all.map((one) => one.getAttribute('data-group'))),
    /** The row of a request by what it is about, the way a person finds it. */
    about: (subject: string | RegExp) => list.locator('[data-row]', { hasText: subject }).first(),
    /** Show what arrived while the list was open. */
    showNew: () => page.locator('[data-fresh]').getByRole('button', { name: 'Show' }).click(),
    select: (id: string) => row(id).click(),
    selected: () => list.locator('[aria-current="true"]').getAttribute('data-row'),
    isUnread: async (id: string) => (await row(id).getAttribute('data-unread')) !== null,
    pane: page.locator('[data-inbox-pane]'),
    /** Take the last decision back from what the inbox says about it (S16). */
    undoLast: () => page.locator('[data-undo-decision]').click(),
    fresh: page.locator('[data-fresh]'),
    /** The line that says what became of the last decision. */
    result: page.locator('[data-result]'),
  }
}
