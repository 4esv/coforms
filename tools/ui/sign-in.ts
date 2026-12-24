import type { Page } from 'playwright'
import { account, SHOWS } from './parts.js'

// ID-7, ADR 0025: the sign-in of a demo, where a visitor chooses a person.

export function signInScreen(page: Page, origin: string) {
  return {
    page,
    open: async () => {
      await page.goto(`${origin}/sign-in`)
      await page.getByRole('heading', { level: 1 }).waitFor({ timeout: SHOWS })
    },
    search: (text: string) => page.getByRole('searchbox', { name: 'Search people' }).fill(text),
    /** Find a person by name and sign in as them. */
    choose: async (name: string) => {
      await page.getByRole('searchbox', { name: 'Search people' }).fill(name)
      await page.locator('[data-person]', { hasText: name }).first().click()
      await account(page).ready()
    },
    /** What a person reads whose sign-in ended while they worked (ID-5). */
    ended: page.getByRole('heading', { name: 'Your session has ended' }),
  }
}
