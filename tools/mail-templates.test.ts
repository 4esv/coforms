import { expect, test } from 'vitest'
import { templateCatalog } from '../server/mail.js'

// Issue #269, SE-2, A4: the catalog of email templates. Each event type that
// SE-2 names has a template with its variables and a preview rendered from
// a sample entry, so an administrator reads what each message says before
// it is sent. The catalog is deterministic (I6): the same public URL gives
// the same previews.

const PUBLIC_URL = 'https://forms.example.test'

test('#269 SE-2 the catalog holds one template per event type with its variables and a preview', () => {
  const catalog = templateCatalog(PUBLIC_URL)
  expect(catalog.map((template) => template.effect).sort()).toEqual(
    [
      'send-assignment',
      'send-completed',
      'send-ended',
      'send-escalation',
      'send-mention',
      'send-reminder',
      'send-sent-back',
      'send-takeover',
      'send-undone',
      'send-unroutable',
      'send-withdrawn-cancelled',
    ].sort()
  )
  for (const template of catalog) {
    expect(template.label.length, `${template.effect} has a label`).toBeGreaterThan(3)
    expect(template.variables, `${template.effect} names its variables`).toContain('step')
    // The starter reads the message about the end, so it does not say who started it.
    expect(template.preview.subject, 'the subject names the form and who started it').toContain(
      ['send-ended', 'send-completed'].includes(template.effect)
        ? 'Equipment request'
        : 'Equipment request from Sam Rivera'
    )
    expect(template.preview.text, `${template.effect} previews a body`).toContain(PUBLIC_URL)
    expect(template.preview.text, 'a preview carries no form value').not.toContain(
      'Three extra credits'
    )
  }
  const sentBack = catalog.find((template) => template.effect === 'send-sent-back')
  expect(sentBack?.variables).toEqual(expect.arrayContaining(['comment', 'actor']))
  expect(sentBack?.preview.text).toContain('Review')
  // Each variable that a template documents shows in its preview.
  const shown: Readonly<Record<string, string>> = {
    form: 'Equipment request',
    number: 'No. 1AE97E',
    starter: 'Sam Rivera',
    actor: 'Lee Okafor',
    comment: 'missing attachment',
    outcome: 'Answer: Approve',
    result: 'rejected',
    reason: 'by phone',
    due: '15 January',
    answers: 'Approve or Send back',
    link: PUBLIC_URL,
  }
  for (const { effect, preview, variables } of catalog) {
    for (const name of variables) {
      if (name === 'step') continue
      const value =
        effect === 'send-completed' && name === 'comment' ? 'at the front desk' : shown[name]
      expect(`${preview.subject}\n${preview.text}`, `${effect} shows ${name}`).toContain(value)
    }
  }
  // Deterministic (I6): two reads give the same previews.
  expect(templateCatalog(PUBLIC_URL)).toEqual(catalog)
})
