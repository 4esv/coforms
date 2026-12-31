import type { Page } from 'playwright'
import { act, dialog, openMenu, SHOWS, toast } from './parts.js'

// SCREENS.md 3.1, ADR 0025: the list of requests, as a table on a desktop and
// as a list on a phone. A row is the same `data-row` in both.

export function requestsScreen(page: Page, origin: string) {
  const rows = page.locator('[data-row]')
  const row = (id: string) => page.locator(`[data-row="${id}"]`)
  const count = page.locator('[data-count]').last()
  return {
    page,
    rows,
    row,
    open: async (query = '') => {
      await page.goto(`${origin}/requests${query}`)
      await page.getByRole('heading', { level: 1, name: 'Requests' }).waitFor({ timeout: SHOWS })
      await page.locator('[aria-busy="false"]').first().waitFor({ timeout: SHOWS })
    },
    ids: () => rows.evaluateAll((all) => all.map((one) => one.getAttribute('data-row') ?? '')),
    /** How many requests the filters match, over all pages. */
    total: async () =>
      (await rows.count()) === 0 ? 0 : Number(await count.getAttribute('data-count')),
    /** Wait until the filters match this many. */
    counts: (total: number) =>
      page.locator(`footer [data-count="${total}"]`).waitFor({ timeout: SHOWS }),
    statusOf: (id: string) => row(id).locator('[data-status]').getAttribute('data-status'),
    /** Open a built-in view by its key, or a saved one by its id. */
    view: (key: string) =>
      page.getByRole('navigation', { name: 'Views' }).locator(`[data-tab-value="${key}"]`).click(),
    viewNamed: (name: string) =>
      page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name }).first(),
    viewCount: (key: string) => page.locator(`[data-view-count="${key}"]`).first().innerText(),
    search: (text: string) =>
      page
        .getByRole('searchbox', { name: 'Filter requests by number, subject or person' })
        .fill(text),
    sortBy: (column: string) =>
      page.getByRole('columnheader', { name: column }).getByRole('button').first().click(),
    order: (column: string) =>
      page.getByRole('columnheader', { name: column }).getAttribute('aria-sort'),
    columns: async () =>
      (await page.getByRole('columnheader').allInnerTexts()).map((text) => text.trim()),
    toggleColumn: async (column: string) => {
      await page.getByRole('button', { name: 'Columns', exact: true }).click()
      await page.getByRole('checkbox', { name: column, exact: true }).click()
      await page.keyboard.press('Escape')
    },

    /** Open the request of a row. */
    follow: async (id: string) => {
      await row(id).getByRole('link').first().click()
      await page.locator('[data-status-line]').waitFor({ timeout: SHOWS })
    },
    preview: page.locator('[data-preview]'),

    select: (id: string) => row(id).getByRole('checkbox').check({ force: true }),
    selected: page
      .getByRole('toolbar', { name: 'Actions on the selected rows' })
      .locator('[data-selected]'),
    /** Approve the chosen requests; the ones that the engine refuses stay chosen. */
    approveSelected: async (comment = '') => {
      const bar = page.getByRole('toolbar', { name: 'Actions on the selected rows' })
      await bar.getByRole('button', { name: 'Approve', exact: true }).click()
      if (comment !== '') await dialog(page).getByRole('textbox').first().fill(comment)
      await dialog(page)
        .getByRole('button', { name: /^Approve/ })
        .click()
    },
    /** What the menu of the selection says about an action that these requests cannot take. */
    whyNot: async (action: string) => {
      const menu = await openMenu(page, 'More actions on the selected requests')
      const entry = menu.getByRole('menuitem', { name: new RegExp(`^${action}`) })
      const found = {
        disabled: (await entry.getAttribute('aria-disabled')) === 'true',
        words: await entry.innerText(),
      }
      await page.keyboard.press('Escape')
      return found
    },
    saveView: async (name: string) => {
      await page.locator('[data-save-view]').click()
      await dialog(page).getByRole('textbox', { name: 'Name' }).fill(name)
      await act(page, 'Save view')
    },
    /** The address of the file with every answer, from the menu "Export". */
    exportAddress: async () => {
      const menu = await openMenu(page, 'Export')
      const href = await menu.locator('a[href*="export.csv"]').first().getAttribute('href')
      await page.keyboard.press('Escape')
      return href
    },
    /** The column of one step on the board, and `ended` for what is closed. */
    column: (step: string) => page.locator(`[data-board-step="${step}"]`),
    noMatch: page.getByRole('heading', { name: 'No requests match these filters' }),
    offline: page.getByText(/^You are offline/),
    /** The page and its reads are on the device (RT-4). */
    keptOnDevice: () =>
      page.waitForFunction(
        () => document.documentElement.dataset.offlineReady === 'true',
        undefined,
        { timeout: SHOWS }
      ),
    toast: toast(page),
  }
}

export type RequestsScreen = ReturnType<typeof requestsScreen>
