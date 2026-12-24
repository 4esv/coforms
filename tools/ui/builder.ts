import type { Page } from 'playwright'
import { dialog, SHOWS } from './parts.js'

// FM-1, WF-1, S01, S03, S04, ADR 0025: the form builder, as two people use it
// at the same time: the fields, the workflow and the publication.

export type BuilderTab = 'fields' | 'workflow' | 'permissions' | 'settings' | 'versions'

export function builderScreen(page: Page, origin: string) {
  const panel = page.locator('[data-panel]')
  const name = panel.locator('input[data-step-name], [data-step-name] input').first()
  return {
    page,
    open: async (form: string, tab: BuilderTab = 'fields') => {
      await page.goto(`${origin}/forms/${encodeURIComponent(form)}/edit/${tab}`)
      await page.locator('[data-standing]').waitFor({ timeout: SHOWS })
    },
    tab: (key: BuilderTab) => page.locator(`[data-builder-tab="${key}"]`).click(),
    /** "Version 1, 2 unpublished changes" */
    standing: page.locator('[data-standing]'),
    saved: () => page.locator('[data-save="saved"]').waitFor({ timeout: SHOWS }),
    /** The others who work on the form now, by name. */
    here: (person: string) => page.getByRole('button', { name: `Follow ${person}` }),
    field: (key: string) => page.locator(`[data-canvas-field="${key}"]`),
    /** Choose a field on the form and give it another label. */
    label: async (key: string, text: string) => {
      await page.locator(`[data-focus-key="${key}"]`).click()
      const box = panel.getByRole('textbox', { name: /^Label/ }).first()
      await box.fill(text)
      await box.blur()
    },
    step: (key: string) => page.locator(`[data-node="${key}"]`),
    /** Add a step behind another one and name it. */
    addStepAfter: async (label: string, title: string) => {
      await page.getByRole('button', { name: `Add a step after ${label}` }).click()
      await name.waitFor({ timeout: SHOWS })
      await name.fill(title)
      await name.press('Enter')
    },
    /** Who acts on the chosen step: these people and nobody else. */
    assign: async (person: string) => {
      const group = panel.getByRole('region', { name: 'Assignees' })
      const box = group.getByRole('combobox').first()
      await box.click()
      await page.keyboard.press('Backspace')
      await page.keyboard.type(person)
      await page.getByRole('option', { name: person }).first().click()
      await page.keyboard.press('Escape')
    },
    assignees: panel.getByRole('region', { name: 'Assignees' }),
    openPublish: async () => {
      await page.locator('[data-publish]').click()
      await page.locator('[data-publish-dialog]').waitFor({ timeout: SHOWS })
      return {
        dialog: page.locator('[data-publish-dialog]'),
        send: async () => {
          await dialog(page)
            .getByRole('button', { name: /^Publish version/ })
            .click()
          await page.locator('[data-publish-dialog]').waitFor({ state: 'detached', timeout: SHOWS })
        },
      }
    },
  }
}

export type BuilderScreen = ReturnType<typeof builderScreen>
