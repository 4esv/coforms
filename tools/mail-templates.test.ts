import { expect, test } from 'vitest'
import { templateCatalog } from '../server/mail.js'

// Issue #269, SE-2, A4: the catalog of email templates. Each event type that
// SE-2 names has a template with its variables and a preview rendered from
// a sample entry, so an administrator reads what each message says before
// it is sent. The catalog is deterministic (I6): the same installation gives
// the same previews.

const PUBLIC_URL = 'https://forms.example.test'
const SITE = {
  publicUrl: PUBLIC_URL,
  organization: 'Harrowfield State University',
  timeZone: 'America/New_York',
}

test('#269 SE-2 the catalog holds one template per event type with its variables and a preview', () => {
  const catalog = templateCatalog(SITE)
  expect(catalog.map((template) => template.effect).sort()).toEqual(
    [
      'send-absence-ended',
      'send-assignment',
      'send-completed',
      'send-ended',
      'send-escalation',
      'send-mention',
      // The same operation as an assignment, after somebody else had the task.
      'send-reassigned',
      'send-reminder',
      'send-sent-back',
      'send-stand-in-gone',
      'send-stand-in-started',
      'send-takeover',
      'send-undone',
      'send-unroutable',
      'send-withdrawn-cancelled',
    ].sort()
  )
  // Each variable that a template documents shows in its preview.
  const shown: Readonly<Record<string, RegExp>> = {
    form: /Position request|Purchase requisition/,
    number: /REQ-13(23|07)/,
    subject: /Records Specialist|Confocal microscope service contract/,
    starter: /Steven Cho|Monica Alvarez|your request/i,
    step: /(\(|Open step: )(Position control|Procurement|Finance|Classification)|Purchase order/,
    actor: /Whitfield|Caldwell|Lindqvist|Rahman|Cho|Stein/,
    comment: /wrote:\n> /,
    reason: /wrote:\n> /,
    outcome: /Outcome: +Approved/,
    result: /Rejected|rejected/,
    undone: /Undone: +Approved at Finance/,
    due: /due: +(Mon|Thu), (Jan 4, 2027, 5:00|Dec 24, 2026, 7:12) (AM|PM) EST/i,
    fields: /Total: +\$48,600\.00|Department: +Registrar/,
    answers: /You can: +Approve, Reject or Return for changes/,
    link: /https:\/\/forms\.example\.test\/(requests\/REQ-|inbox|preferences)/,
    person: /You stand in for James Caldwell/,
    standIn: /Nadia Rahman/,
    from: /from Dec 14/,
    until: /(until|to) (Jan 6|Dec 23)/,
    note: /wrote:\n> /,
    requests: /REQ-(1307|1291): +Purchase: /,
  }
  for (const { effect, label, preview, variables } of catalog) {
    expect(label.length, `${effect} has a label`).toBeGreaterThan(3)
    expect(preview.html).toContain('Harrowfield State University')
    for (const name of variables) {
      expect(`${preview.subject}\n${preview.text}`, `${effect} shows ${name}`).toMatch(shown[name])
    }
  }
  // Deterministic (I6): two reads give the same previews.
  expect(templateCatalog(SITE)).toEqual(catalog)
})
