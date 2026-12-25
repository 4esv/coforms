import type { Page } from 'playwright'
import { act, dialog, openMenu, SHOWS, words } from './parts.js'

// S19, ADR 0035: the agents of a person, and what one prepared on a request.

export function agentsScreen(page: Page, origin: string) {
  const table = page.locator('[data-row]')
  const row = (name: string) => table.filter({ hasText: name })
  return {
    page,
    row,
    open: async (whose: 'mine' | 'everybody' = 'mine') => {
      await page.goto(`${origin}${whose === 'mine' ? '/preferences/agents' : '/agents'}`)
      await page.locator('[data-add-agent], [data-row]').first().waitFor({ timeout: SHOWS })
    },
    /** Add one for one form, and answer the key that shows once. */
    add: async (name: string, form: string): Promise<string> => {
      await page.locator('[data-add-agent]').first().click()
      const sheet = dialog(page)
      await sheet.getByRole('textbox', { name: 'Name' }).fill(name)
      await sheet.locator('[data-agent-never]').waitFor({ timeout: SHOWS })
      // With a search inside, the field itself is a button and the search the combobox.
      await sheet.getByLabel(/^Forms/).click()
      await page.getByRole('option', { name: form }).click()
      await page.keyboard.press('Escape')
      await sheet.getByRole('button', { name: 'Add agent', exact: true }).click()
      const key = page.locator('[data-agent-key]')
      await key.waitFor({ timeout: SHOWS })
      const text = await words(key)
      await page.locator('[data-agent-done]').click()
      await key.waitFor({ state: 'detached', timeout: SHOWS })
      return text
    },
    end: async (name: string) => {
      const menu = await openMenu(page, `More about ${name}`)
      await menu.getByRole('menuitem', { name: 'End…' }).click()
      await act(page, 'End agent')
    },
    /** What it did, as the sheet at the side lists it. */
    activity: async (name: string) => {
      const menu = await openMenu(page, `More about ${name}`)
      await menu.getByRole('menuitem', { name: 'What it did' }).click()
      const sheet = page.locator('[data-agent-activity]')
      await sheet.locator('[data-timeline-seq]').first().waitFor({ timeout: SHOWS })
      return words(sheet)
    },
  }
}

/** The card of a prepared decision over the buttons of the decision (AG-4). */
export function preparedCard(page: Page) {
  const card = page.locator('[data-prepared]').first()
  return {
    card,
    shows: async () => {
      await card.waitFor({ timeout: SHOWS })
      return words(card)
    },
    use: async () => {
      await card.locator('[data-use-prepared]').click()
      await page.locator('[data-prepared][data-used]').waitFor({ timeout: SHOWS })
    },
    setAside: async () => {
      await card.locator('[data-set-aside]').click()
      await card.waitFor({ state: 'detached', timeout: SHOWS })
    },
  }
}
