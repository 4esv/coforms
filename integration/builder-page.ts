import type { Page } from 'playwright'

// Issue #294: how a person reaches a setting in the builder. The builder shows
// one step on its canvas, and the settings of what is selected beside it, so a
// test selects a step before it reads or changes that step.

/** Leave the focused input, so the builder takes its finished value. */
export async function blur(page: Page): Promise<void> {
  await page.locator('[data-builder-title]').click()
}

/** Show one step on the canvas, with its settings beside it. */
export async function openStep(page: Page, index: number): Promise<void> {
  await page.click(`[data-select-step="${index}"]`)
  await page.locator(`[data-step-index="${index}"]`).waitFor()
  await page.click('[data-panel-tab="step"]')
}

/** Show the settings of the whole form. */
export async function openFlowSettings(page: Page): Promise<void> {
  await page.click('[data-panel-tab="flow"]')
}

/** Open one closed group of the settings: targets (the step as text), timing, rules or grants. */
export async function openGroup(page: Page, key: string): Promise<void> {
  const group = page.locator(`[data-group="${key}"]`)
  if ((await group.getAttribute('open')) === null) await group.locator('summary').first().click()
}

/** Name who acts on the step on the canvas, as a target. */
export async function setTargets(page: Page, targets: string): Promise<void> {
  await openGroup(page, 'targets')
  await page.fill('[data-target="0"]', targets)
  await blur(page)
}

/** Name the answers of the step on the canvas, as the engine stores them. */
export async function setOutcomes(page: Page, outcomes: string): Promise<void> {
  await openGroup(page, 'targets')
  await page.fill('[data-outcomes]', outcomes)
  await blur(page)
}

/** Make a form from its title, with an address of its own (DF-1). */
export async function createForm(
  page: Page,
  form: { readonly slug: string; readonly title: string },
  button = 'Create form'
): Promise<void> {
  await page.click('[data-edit-address]')
  await page.fill('#flow-slug', form.slug)
  await page.fill('#flow-title', form.title)
  await page.getByRole('button', { name: button }).click()
}

/** Add a field from the palette to the step on the canvas, with its key and its label. */
export async function addField(
  page: Page,
  field: { readonly key: string; readonly label: string; readonly control?: string }
): Promise<void> {
  await page.click('[data-add-field]')
  await page.click(`[data-add-control="${field.control ?? 'text'}"]`)
  await page.fill('[data-panel="field"] [data-field-key]', field.key)
  await blur(page)
  await page.fill(`[data-name="${field.key}"] [data-field-label]`, field.label)
  await blur(page)
}

/** Publish the draft through the question that says what changes. */
export async function publishDraft(page: Page): Promise<void> {
  await page.click('[data-publish]')
  const confirm = page.locator('.dialog .btn-primary')
  await confirm.waitFor({ timeout: 30_000 })
  // The tests that need a permission give it where they prove it.
  const give = page.locator('[data-publish-grants]')
  if ((await give.count()) > 0) await give.uncheck()
  await confirm.click()
}
