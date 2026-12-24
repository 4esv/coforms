import type { Locator, Page } from 'playwright'

// ADR 0025: what every screen of the interface has, for the suites. A locator
// here is a role with its name, or a `data-` attribute of PATTERNS.md; a class
// name never is one, because the build makes it.

/** How long a page may take to show what an action led to. */
export const SHOWS = 15_000

/** The dialog that is open, on a phone the sheet. The one opened last wins. */
export const dialog = (page: Page): Locator => page.locator('dialog[open], [role="dialog"]').last()

/** Fill the dialog, press its action and wait until it is gone: the act stood. */
export async function act(page: Page, action: string | RegExp): Promise<void> {
  const open = dialog(page)
  await open.getByRole('button', { name: action, exact: true }).click()
  await open.waitFor({ state: 'detached', timeout: SHOWS })
}

/** What tells the result of an action: a toast, or the bar in the place of the decision. */
export const toast = (page: Page): Locator =>
  page.locator('[data-toast-id], [data-decided], [data-news]').last()

/** Open a menu by the name of its button, and wait for its entries. */
export async function openMenu(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name, exact: true }).first().click()
  const menu = page.getByRole('menu').last()
  await menu.waitFor({ timeout: SHOWS })
  return menu
}

/** The words of the entries of a menu, in order. */
export const entries = async (menu: Locator): Promise<readonly string[]> =>
  (await menu.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())

/** Go to a page of the product by its name in the navigation. */
export const go = (page: Page, name: string): Promise<void> =>
  page
    .getByRole('navigation')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .first()
    .click()

/** The bell: what the product told the person (NT-1). */
export function bell(page: Page) {
  const notes = page.locator('[data-note]')
  return {
    open: async () => {
      await page
        .getByRole('button', { name: /^Notifications/ })
        .first()
        .click()
      await notes.first().waitFor({ timeout: SHOWS })
    },
    /** What it says about one request, the newest first. */
    about: (number: string): Locator => notes.filter({ hasText: number }),
    follow: async (number: string) => {
      await notes.filter({ hasText: number }).first().getByRole('link').first().click()
      await page.locator('[data-status-line]').waitFor({ timeout: SHOWS })
    },
  }
}

/** Press Tab until something has the focus. Answers how many times, so a long way shows. */
export async function tabTo(page: Page, goal: Locator, most = 80): Promise<number> {
  for (let times = 0; times <= most; times += 1) {
    const there = await goal.evaluate((element) => element.contains(document.activeElement))
    if (there) return times
    await page.keyboard.press('Tab')
  }
  throw new Error(`the keyboard does not reach it in ${most} steps`)
}

/** Every text of a locator without the white space of its markup. */
export const words = async (locator: Locator): Promise<string> =>
  (await locator.innerText()).replace(/\s+/g, ' ').trim()

/** The account at the end of the navigation: who acts, and how changes arrive. */
export function account(page: Page) {
  const button = page.locator('[data-account]').first()
  return {
    ready: () => button.waitFor({ timeout: SHOWS }),
    name: async () => (await button.getAttribute('aria-label'))?.replace(/^Account: /, ''),
    /** Live, degraded, polling, offline, or none on a page that follows nothing (RT-1). */
    mode: async (): Promise<string | null> => {
      await button.click()
      const line = page.locator('[data-connection]').last()
      await line.waitFor({ timeout: SHOWS })
      const mode = await line.getAttribute('data-mode')
      await page.keyboard.press('Escape')
      await line.waitFor({ state: 'hidden', timeout: SHOWS })
      return mode
    },
    signOut: async () => {
      await button.click()
      await page.getByRole('menuitem', { name: 'Sign out' }).click()
    },
  }
}

/**
 * Collect what went wrong on a page while a suite used it: an exception, a
 * refused script or style (the page policy), a failed file of the interface.
 * An answer of the API that refuses is the business of the suite.
 */
export function faultsOf(page: Page): readonly string[] {
  const faults: string[] = []
  page.on('pageerror', (error) => faults.push(`exception: ${error.message}`))
  page.on('console', (message) => {
    const text = message.text()
    if (message.type() !== 'error') return
    // The browser writes one line for every answer of 400 and above.
    if (/^Failed to load resource/.test(text)) return
    // A suite that cuts the connection off is no fault of the page (RT-4).
    if (text.includes('ERR_INTERNET_DISCONNECTED')) return
    // The place in the built file tells which component it was.
    const { url, columnNumber } = message.location()
    faults.push(`console: ${text} (${url.split('/').at(-1)}:${columnNumber})`)
  })
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    if (pathname.startsWith('/assets/') && response.status() >= 400) {
      faults.push(`${response.status()}: ${pathname}`)
    }
  })
  return faults
}
