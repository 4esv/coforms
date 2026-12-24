import type { Page } from 'playwright'
import { SHOWS } from './parts.js'

// FM-1..FM-4, S06, ADR 0025: a form that somebody fills in, its review, and
// the way out. The same page serves a new request, a draft and a request that
// came back for changes.

/** A file as a person has it on their desk. */
export type Paper = {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

export function newRequestScreen(page: Page, origin: string) {
  const row = (field: string) => page.locator(`[data-field-row="${field}"]:visible`)
  const cell = (at: number, column: number) =>
    page.locator(`[data-cell="${at}.${column}"]:visible input`)
  const next = page.locator('[data-submit]')
  return {
    page,
    row,
    openForms: async () => {
      await page.goto(`${origin}/requests/new`)
      await page.getByRole('searchbox', { name: 'Find a form' }).waitFor({ timeout: SHOWS })
    },
    /** From any page: "New request" in the navigation, then the form by its title. */
    begin: async (title: string) => {
      await page.getByRole('link', { name: 'New request' }).first().click()
      await page.getByRole('searchbox', { name: 'Find a form' }).fill(title)
      await page.getByRole('main').getByRole('link', { name: title }).first().click()
      await page.getByRole('heading', { level: 1, name: title }).waitFor({ timeout: SHOWS })
      await next.waitFor({ timeout: SHOWS })
    },
    write: (field: string, text: string) =>
      row(field).locator('input:visible, textarea:visible').first().fill(text),
    /** An amount or a number stands when the focus leaves its field. */
    writeNumber: async (field: string, value: number) => {
      const box = row(field).locator('input:visible').first()
      await box.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type(String(value))
      await box.blur()
    },
    /** A date is typed the way a person writes it, and stands when the focus leaves. */
    writeDate: async (field: string, text: string) => {
      const box = row(field).locator('input:visible').first()
      await box.fill(text)
      await box.press('Enter')
      await box.blur()
    },
    /** One of the choices that all show. */
    pick: (field: string, option: string) =>
      row(field).getByText(option, { exact: true }).first().click(),
    /** One of a list that opens. */
    choose: async (field: string, option: string) => {
      await row(field).locator('button:visible').first().click()
      await page.getByRole('option', { name: option, exact: true }).first().click()
    },
    /** The rows of a table, from the first; each row that is not there is added. */
    fillRows: async (rows: readonly (readonly (string | number)[])[]) => {
      for (const [at, values] of rows.entries()) {
        if ((await cell(at, 0).count()) === 0) {
          await page.locator('[data-add-row]:visible').first().click()
          await cell(at, 0).waitFor({ timeout: SHOWS })
        }
        for (const [column, value] of values.entries()) {
          await cell(at, column).fill(String(value))
          await cell(at, column).blur()
        }
      }
    },
    cell,
    rowsTotal: page.locator('[data-rows-total]'),
    attach: async (field: string, paper: Paper) => {
      const chooser = page.waitForEvent('filechooser')
      await row(field).getByText('Choose file').click()
      await (await chooser).setFiles({ ...paper })
      await row(field).locator('[data-file-state="held"]').waitFor({ timeout: SHOWS })
    },
    sign: (field: string, name: string) =>
      page.locator(`[data-signature-name="${field}"]`).fill(name),
    /** How many required answers are open, as the bar says it. */
    missing: async () => {
      const button = page.locator('[data-missing]')
      return (await button.count()) === 0 ? 0 : Number(await button.getAttribute('data-missing'))
    },
    /** What the approver said about an answer, beside that answer. */
    about: (field: string) => page.locator(`[data-comment-about="${field}"]`),
    /** The banner of a form that began from an earlier request. */
    copied: page.locator('[data-copied-from]'),
    returned: page.locator('[data-returned]'),
    /** Every answer is with the server (I15). */
    saved: () => page.locator('[data-save="saved"]').waitFor({ timeout: SHOWS }),
    route: page.getByRole('region', { name: 'What happens next' }).first(),
    problems: page.locator('[data-problems]'),
    toReview: async () => {
      await next.click()
      await page.waitForURL(/\/review$/, { timeout: SHOWS })
      await page.getByRole('heading', { level: 2, name: 'Who gets it next' }).first().waitFor()
    },
    /** Send it, and wait for the page of the request. */
    submit: async () => {
      await next.click()
      await page.waitForURL(/\/requests\/(?!new)[^/]+$/, { timeout: SHOWS })
      await page.locator('[data-status-line]').waitFor({ timeout: SHOWS })
    },
    next,
  }
}

export type NewRequestScreen = ReturnType<typeof newRequestScreen>
