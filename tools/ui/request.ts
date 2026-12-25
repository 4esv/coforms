import { readFileSync } from 'node:fs'
import type { Download, Locator, Page } from 'playwright'
import { act, dialog, entries, openMenu, SHOWS, toast, words } from './parts.js'

// SCREENS.md 3.2, ADR 0025: one request, as a person reads it and acts on it.

export type Panel = 'request' | 'overview' | 'comments' | 'activity' | 'files'

/** What a menu entry opens, and the words on the action of its dialog. */
const ACTIONS = {
  'take-over': ['Take over…', 'Take over', '[data-takeover-reason]'],
  withdraw: ['Withdraw…', 'Withdraw request', '[data-withdraw-reason]'],
  cancel: ['Cancel request…', 'Cancel request', '[data-cancel-reason]'],
} as const

export function requestScreen(page: Page, origin: string) {
  const bar = page.locator('[data-decision]')
  const step = (key: string): Locator => page.locator(`[data-tracker]:visible [data-step="${key}"]`)
  const event = (type: string): Locator => page.locator(`[data-timeline-type="${type}"]`)
  const outcome = (key: string): Locator => bar.locator(`[data-outcome="${key}"]`)
  const facts = page.locator('[data-status-line]')

  const show = async (panel: Panel): Promise<void> => {
    await page
      .getByRole('navigation', { name: 'Parts of the request' })
      .locator(`[data-tab-value="${panel}"]`)
      .click()
  }
  /** An act of the bar by its button, or by its entry in "More" where the bar is narrow. */
  const press = async (button: Locator, entry: string | RegExp): Promise<void> => {
    const folded = bar.getByRole('button', { name: /^More( decisions)?$/ })
    await button.or(folded).first().waitFor({ timeout: SHOWS })
    if (await button.isVisible()) return button.click()
    await folded.click()
    await page.getByRole('menuitem', { name: entry }).click()
  }
  /** Choose an entry of "More actions", give the reason in its dialog and do it. */
  const more = async (what: keyof typeof ACTIONS, reason: string): Promise<void> => {
    const [entry, action, field] = ACTIONS[what]
    const menu = await openMenu(page, 'More actions')
    await menu.getByRole('menuitem', { name: entry }).click()
    if (reason !== '') await dialog(page).locator(field).fill(reason)
    await act(page, action)
  }

  return {
    page,
    bar,
    step,
    event,
    outcome,
    /** Open it by its id or by its number. */
    open: async (id: string, panel?: Panel) => {
      const query = panel === undefined ? '' : `?panel=${panel}`
      await page.goto(`${origin}/requests/${encodeURIComponent(id)}${query}`)
      await facts.waitFor({ timeout: SHOWS })
    },
    show,
    title: () => words(page.getByRole('heading', { level: 1 })),
    /** The state of the request beside its title, by its key and in words. */
    status: async () => {
      const badge = page.locator('header [data-status]').first()
      return { key: await badge.getAttribute('data-status'), words: await words(badge) }
    },
    /** Wait until the request stands in a state. */
    becomes: (status: string) =>
      page.locator(`header [data-status="${status}"]`).first().waitFor({ timeout: SHOWS }),
    /** The line under the title: who asks, the step and the due time. */
    facts: async () => {
      // The person comes with the row, a moment after the step.
      await facts.locator('.truncate').first().waitFor({ timeout: SHOWS })
      return words(facts)
    },
    /** Every banner over the form: returned, closed, ended, nobody. */
    banner: (text: string | RegExp) => page.getByText(text).first(),
    answer: (field: string) => page.locator(`[data-field-row="${field}"]`),
    fill: async (field: string, value: string) => {
      const row = page.locator(`[data-field-row="${field}"]`)
      await row.locator('input, textarea').first().fill(value)
    },
    /** Wait until a step stands in a state of the engine's tracker (VT-2). */
    stepIs: (key: string, state: string) =>
      page
        .locator(`[data-tracker]:visible [data-step="${key}"][data-state="${state}"]`)
        .waitFor({ timeout: SHOWS }),
    /** The states of all steps, in order. */
    steps: () =>
      page
        .locator('[data-tracker]:visible [data-step]')
        .evaluateAll((all) =>
          all.map((one) => [one.getAttribute('data-step'), one.getAttribute('data-state')])
        ),

    /** The offices that decide side by side on a step, with the state of each (WF-6). */
    parts: () =>
      page
        .locator('[data-tracker]:visible [data-part]')
        .evaluateAll((all) =>
          all.map((one) => [one.getAttribute('data-part'), one.getAttribute('data-state')])
        ),

    /** The one button of a step that nobody holds. */
    mayClaim: async () => (await bar.locator('[data-claim], [data-may-claim]').count()) > 0,
    /** Take the step: from its button, or from "More" where nobody else could take it. */
    claim: async () => {
      await press(bar.locator('[data-claim]').first(), 'Claim')
      await bar
        .locator('[data-claim], [data-may-claim]')
        .first()
        .waitFor({ state: 'detached', timeout: SHOWS })
    },
    /** The outcomes that the bar offers, in order; the primary one is last. */
    outcomes: () =>
      bar
        .locator('[data-outcome]')
        .evaluateAll((all) => all.map((one) => one.getAttribute('data-outcome'))),
    /** Press an outcome that needs no words. */
    decide: (key: string) => outcome(key).click(),
    /** Open the comment that goes with a decision and write it. */
    comment: async (text: string) => {
      await press(bar.getByRole('button', { name: /^Add (a )?comment/ }), 'Add comment')
      await bar.locator('[data-outcome-comment]').fill(text)
    },
    /** Press an outcome that asks for a reason, and give it. */
    refuse: async (key: string, reason: string, action: string) => {
      await press(outcome(key), new RegExp(`^${action.replace(/ request$/, '')}`))
      await dialog(page).locator('[data-outcome-comment]').fill(reason)
      await act(page, action)
    },
    /** What the bar says about a refusal: an alert beside the buttons. */
    refusal: bar.getByRole('alert'),

    /** Whether the person may return the request, and the steps they may name. */
    mayReturn: async () => (await bar.locator('[data-open="send-back"]').count()) > 0,
    openReturn: async () => {
      await bar.locator('[data-open="send-back"]').click()
      const form = dialog(page)
      await form.locator('[data-send-back-comment]').waitFor({ timeout: SHOWS })
      return {
        steps: () => form.getByRole('radio').evaluateAll((all) => all.map((one) => one.id)),
        action: form.getByRole('button', { name: 'Return for changes', exact: true }),
        choose: (label: string) => form.getByRole('radio', { name: label }).check(),
        write: (text: string) => form.locator('[data-send-back-comment]').fill(text),
        send: () => act(page, 'Return for changes'),
      }
    },

    /** The words of "More actions". */
    actions: async () => {
      const found = await entries(await openMenu(page, 'More actions'))
      await page.keyboard.press('Escape')
      return found
    },
    takeOver: (reason: string) => more('take-over', reason),
    withdraw: (reason: string) => more('withdraw', reason),
    cancel: (reason: string) => more('cancel', reason),
    release: async () => {
      const menu = await openMenu(page, 'More actions')
      await menu.getByRole('menuitem', { name: 'Release task' }).click()
    },
    reassign: async (person: string, reason: string) => {
      const menu = await openMenu(page, 'More actions')
      await menu.getByRole('menuitem', { name: /^(Reassign|Assign)…$/ }).click()
      const form = dialog(page)
      await form.getByRole('combobox', { name: 'Assign to' }).click()
      await page.keyboard.type(person)
      await page.getByRole('option', { name: person }).first().click()
      await form.locator('[data-reassign-reason]').fill(reason)
      await act(page, /^(Reassign|Assign)$/)
    },
    /** Begin a comment about one answer, from the answer itself (VT-8). */
    askAbout: async (field: string) => {
      const row = page.locator(`[data-field-row="${field}"]`).first()
      await row.scrollIntoViewIfNeeded()
      await row.hover()
      await page.locator(`[data-comments-on="${field}"]`).first().click()
      await page.getByRole('textbox', { name: 'Write a comment' }).waitFor({ timeout: SHOWS })
    },
    /** The mark on an answer that changed after a return (S11). */
    changed: (field: string) => page.locator(`[data-changed="${field}"]`),
    /** From the banner to what changed: each answer with its words before and after. */
    showChanges: async () => {
      await page.getByRole('button', { name: 'Show changes' }).click()
      await page.getByRole('radio', { name: 'Changes' }).click()
      await page.locator('[data-change]').first().waitFor({ timeout: SHOWS })
    },
    changes: page.locator('[data-change]'),
    /** Choose from a list in the step of the person who decides. */
    choose: async (field: string, option: string) => {
      await page.locator(`[data-field-row="${field}"] button`).first().click()
      await page.getByRole('option', { name: option }).first().click()
    },
    confirm: (field: string) =>
      page.locator(`[data-field-row="${field}"]`).getByRole('checkbox').check(),
    /** Write a name as a signature (FM-8). */
    sign: (field: string, name: string) =>
      page.locator(`[data-signature-name="${field}"]`).fill(name),
    /** The way of the requester from a returned request to its form. */
    toForm: page.locator('[data-continue]'),
    signature: (field: string) => page.locator(`[data-signature="${field}"]`),
    /** The form again with the answers of this request, from the banner that says how it ended. */
    again: page.locator('[data-again]'),
    /** The conditions of an approval, for everybody on the request (ADR 0021). */
    conditions: page.locator('[data-conditions]'),
    /** The line that says who decided the step first, and what became of the reader's decision (A4). */
    overtaken: page.locator('[data-overtaken]'),
    /** Words of a decision that somebody else made first (A4). */
    leftover: page.locator('[data-leftover]'),

    /** Take a withdrawal or a cancellation back, from its banner (WF-5). */
    reopen: () => page.locator('[data-undo]').click(),
    mayReopen: page.locator('[data-undo]'),

    /** Undo the newest action from the history, with a reason (WF-5). */
    undo: async (reason: string) => {
      await page.locator('[data-undo-action]').first().click()
      await dialog(page).locator('[data-undo-reason]').fill(reason)
      // The action names what it undoes: "Undo", or "Undo the approval".
      await act(page, /^Undo/)
    },
    mayUndo: page.locator('[data-undo-action]'),
    /** Every event of the log, with its number, in place of the summary. */
    auditLog: async () => {
      await page.getByRole('radio', { name: 'Audit log' }).click()
      await page.locator('[data-timeline-changes]').first().waitFor({ timeout: SHOWS })
    },
    /** The numbers and the types of the events that the history shows, from the top. */
    history: () =>
      page.locator('[data-timeline-type]').evaluateAll((all) =>
        all.map((one) => ({
          seq: Number(one.getAttribute('data-timeline-seq')),
          type: one.getAttribute('data-timeline-type'),
        }))
      ),
    withFormChanges: () => page.locator('[data-timeline-changes]').check(),

    comments: page.locator('[data-comment]'),
    say: async (text: string) => {
      await page.getByRole('textbox', { name: /^Write a (comment|reply)$/ }).fill(text)
    },
    /** Choose who reads a comment: the entry of "Visible to". */
    visibleTo: async (who: string) => {
      await page.getByRole('combobox', { name: 'Visible to' }).click()
      await page.getByRole('option', { name: who }).click()
    },
    send: (label: 'Comment' | 'Reply' = 'Comment') =>
      page.getByRole('button', { name: label, exact: true }).last().click(),
    reply: (text: string) =>
      page
        .locator('article', { hasText: text })
        .getByRole('button', { name: 'Reply', exact: true })
        .first()
        .click(),

    /** The names of the others who look at it now (RT-2). */
    present: page.locator('[data-presence]'),
    pdf: page.locator('[data-print-pdf]'),
    /** Press "Print or save as PDF" and answer the file that the browser gets. */
    downloadPdf: async (): Promise<Buffer> => {
      const context = page.context()
      const file = new Promise<Download>((got) => {
        context.once('page', (tab) => tab.once('download', got))
        page.once('download', got)
      })
      await page.locator('[data-print-pdf]').first().click()
      return readFileSync(await (await file).path())
    },
    toast: toast(page),
    /** What a person reads who may not, or may no longer, read it (I8). */
    closedTo: page.getByRole('heading', { name: /access/ }),
  }
}

export type RequestScreen = ReturnType<typeof requestScreen>
