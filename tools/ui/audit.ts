import type { Page } from 'playwright'
import { SHOWS } from './parts.js'

// VT-6, VT-9, S15, ADR 0025: what an administrator reads afterwards: the audit
// log over everything, and the report of one form.

export function auditScreen(page: Page, origin: string) {
  const table = page.getByRole('main')
  return {
    page,
    open: async () => {
      await page.goto(`${origin}/audit`)
      await page.getByRole('heading', { level: 1, name: 'Audit log' }).waitFor({ timeout: SHOWS })
      await page.locator('[data-open-entry]').first().waitFor({ timeout: SHOWS })
    },
    search: (text: string) =>
      page.getByRole('searchbox', { name: 'Filter events by action, person or object' }).fill(text),
    /** Every row that shows is about this request: the search is done. */
    only: async (number: string) => {
      await table
        .locator('[data-row]')
        .filter({ hasNotText: number })
        .first()
        .waitFor({ state: 'detached', timeout: SHOWS })
      await table.locator('[data-open-entry]').first().waitFor({ timeout: SHOWS })
    },
    rows: table.locator('[data-open-entry]'),
    /** What the actions of the rows say, the newest first. */
    actions: async () =>
      (await table.locator('[data-open-entry]').allInnerTexts()).map((text) => text.trim()),
    openEntry: async (action: string) => {
      await table.locator('[data-open-entry]', { hasText: action }).first().click()
      await page.locator('[data-entry]').waitFor({ timeout: SHOWS })
    },
    entry: page.locator('[data-entry]'),
  }
}

export function reportScreen(page: Page, origin: string) {
  return {
    page,
    open: async (form: string) => {
      await page.goto(`${origin}/reports/${encodeURIComponent(form)}`)
      await page.getByRole('heading', { level: 1 }).waitFor({ timeout: SHOWS })
      await page.locator('[data-finding], [data-few], [data-previous]').first().waitFor()
    },
    steps: page.getByRole('region', { name: 'Steps' }),
  }
}
