import type { Page } from 'playwright'
import { act, dialog, openMenu, SHOWS } from './parts.js'

// ID-4..6, AS-6, AC-2, AC-3, ADR 0025: people, groups and teams, roles and
// access. The three share their tables, so they share this file.

const opened = async (page: Page, address: string): Promise<void> => {
  await page.goto(address)
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: SHOWS })
}

/** Choose somebody in a field that searches while a person types. */
async function choose(page: Page, field: string | RegExp, name: string): Promise<void> {
  await dialog(page).getByRole('combobox', { name: field }).click()
  await page.keyboard.type(name)
  await page.getByRole('option', { name }).first().click()
}

export function peopleScreen(page: Page, origin: string) {
  return {
    page,
    open: () => opened(page, `${origin}/people`),
    openPerson: (id: string) => opened(page, `${origin}/people/${encodeURIComponent(id)}`),
    row: (id: string) => page.locator(`[data-row="${id}"]`),
    search: (text: string) =>
      page.getByRole('searchbox', { name: 'Filter people by name, email or title' }).fill(text),
    /** Find a person in the list and open their page. */
    follow: async (name: string) => {
      await page
        .getByRole('searchbox', { name: 'Filter people by name, email or title' })
        .fill(name)
      await page.getByRole('main').getByRole('link', { name, exact: true }).first().click()
      await page.getByRole('heading', { level: 1, name }).waitFor({ timeout: SHOWS })
    },
    /** What the page lists as open work of the person. */
    work: page.getByRole('main').locator('a[href^="/requests/REQ-"]'),
    /** What follows from a deactivation, before it happens (ID-5). */
    openDeactivation: async (name: string) => {
      const menu = await openMenu(page, `More about ${name}`)
      await menu.getByRole('menuitem', { name: 'Deactivate' }).click()
      const form = dialog(page)
      await form.locator('[data-deactivation]').waitFor({ timeout: SHOWS })
      return {
        follows: form.locator('[data-deactivation]'),
        heir: form.getByRole('combobox', { name: /^Reassign/ }),
        giveTo: (person: string) => choose(page, /^Reassign/, person),
        send: () => act(page, /^Deactivate( and reassign)?$/),
      }
    },
    /** What the deactivation did. */
    deactivated: page.locator('[data-deactivated]'),
    mayAdd: page.locator('[data-add-person]'),
    /** Add a person, and answer the password that the page shows once (ID-6). */
    add: async (person: { readonly name: string; readonly email: string }) => {
      await page.locator('[data-add-person]').click()
      const form = dialog(page)
      await form.getByRole('textbox', { name: 'Name' }).fill(person.name)
      await form.getByRole('textbox', { name: 'Email' }).fill(person.email)
      await form.getByRole('button', { name: 'Add person', exact: true }).click()
      const password = page.locator('[data-created-password]')
      await password.waitFor({ timeout: SHOWS })
      const text = await password.innerText()
      await dialog(page).getByRole('button', { name: 'Done' }).click()
      return text
    },
  }
}

export function groupsScreen(page: Page, origin: string) {
  return {
    page,
    open: (kind: 'groups' | 'teams' = 'teams') => opened(page, `${origin}/groups?kind=${kind}`),
    row: (name: string) => page.locator('[data-row]', { hasText: name }),
    mayCreate: page.locator('[data-new-team]'),
    create: async (name: string) => {
      await page.locator('[data-new-team]').click()
      await dialog(page).getByRole('textbox', { name: 'Name' }).fill(name)
      await act(page, 'Create team')
    },
    addMember: async (person: string) => {
      await page.locator('[data-add-members]').click()
      await choose(page, 'People', person)
      await act(page, 'Add people')
    },
    removeMember: (person: string) =>
      page.getByRole('button', { name: `Remove ${person}`, exact: true }).click(),
    undo: () => page.locator('[data-undo]').click(),
  }
}

export function accessScreen(page: Page, origin: string) {
  return {
    page,
    open: () => opened(page, `${origin}/access`),
    openRole: (key: string) => opened(page, `${origin}/access/roles/${encodeURIComponent(key)}`),
    mayAssign: page.locator('[data-assign-role]'),
    /** Give a person, a group or a team a role on a form, or on every form (S02, AC-3). */
    assign: async (grant: {
      readonly to: string
      readonly role: string
      readonly form?: string
      readonly reason?: string
    }) => {
      await page.locator('[data-assign-role]').first().click()
      await choose(page, 'Person, group or team', grant.to)
      const form = dialog(page)
      await form.locator('[data-role-field]').click()
      await page.getByRole('option', { name: grant.role }).first().click()
      if (grant.form !== undefined) {
        await form.locator('[data-form-field]').click()
        await page.getByRole('option', { name: grant.form }).first().click()
      }
      if (grant.reason !== undefined) {
        await form.getByRole('textbox', { name: 'Reason' }).fill(grant.reason)
      }
      await act(page, 'Assign role')
    },
  }
}
