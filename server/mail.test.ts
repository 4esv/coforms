import { expect, test } from 'vitest'
import { COMPLETED_NOTIFICATION, ENDED_NOTIFICATION } from '../engine/action.js'
import { MENTION_EMAIL } from '../engine/comments.js'
import { ABSENCE_OVER, STAND_IN_GONE, STAND_IN_STARTED } from '../engine/period.js'
import { ESCALATION_EMAIL, REMINDER_EMAIL } from '../engine/reminders.js'
import { UNROUTABLE_ALERT } from '../engine/routing.js'
import { SENT_BACK_NOTIFICATION } from '../engine/sendBack.js'
import { ASSIGNMENT_EMAIL } from '../engine/submission.js'
import { TAKEOVER_NOTIFICATION } from '../engine/takeover.js'
import { UNDO_NOTIFICATION } from '../engine/undo.js'
import { WITHDRAW_CANCEL_NOTIFICATION } from '../engine/withdraw.js'
import { defaultConfig, loadConfig } from './config.js'
import { checkMail, type MailEntry, type MailFacts, type MailSite, renderMail } from './mail.js'
import { withoutWords } from './message.js'

// Issue #240, SE-2, I6, I8: a message is a pure function of its outbox row, the
// facts that the worker read for its reader and the installation. It says what
// happened and who did it, and the HTML body escapes every value.

const SITE: MailSite = {
  publicUrl: 'https://forms.example.test/',
  organization: 'Harrowfield State University',
  timeZone: 'America/New_York',
  now: Date.UTC(2026, 11, 24, 15),
}

const FACTS: MailFacts = {
  number: 'REQ-1323',
  subject: 'Records Specialist',
  form: 'Position request',
  starter: 'Steven Cho',
}

const mailOf = (effect: string, more: Partial<MailEntry> = {}, site = SITE) =>
  renderMail(
    {
      id: 'op-1:0',
      effect,
      recipient: 'rebecca@example.test',
      payload: { to: 'rebecca', step: 'position_control' },
      instanceId: 'instance-1',
      flowSlug: 'position-request',
      facts: FACTS,
      ...more,
    },
    site
  )

test('#240 SE-2 the email of a task says who asks for what, by when, and why it came', () => {
  const mail = mailOf(ASSIGNMENT_EMAIL, {
    facts: {
      ...FACTS,
      dueAt: Date.UTC(2027, 0, 2, 22),
      outcomes: ['approve', 'reject', 'send_back'],
      answers: [['Salary range, maximum', '$92,000.00']],
    },
  })
  expect(mail.to).toBe('rebecca@example.test')
  expect(mail.subject).toBe('Approval needed: REQ-1323 Records Specialist, due Jan 2')
  expect(mail.text).toBe(
    [
      'REQ-1323: Records Specialist',
      '',
      'Steven Cho asks for your approval (Position control).',
      '',
      'Requester:             Steven Cho',
      'Form:                  Position request',
      'Salary range, maximum: $92,000.00',
      'Due:                   Sat, Jan 2, 2027, 5:00 PM EST',
      'You can:               Approve, Reject or Return for changes',
      '',
      'Open REQ-1323:',
      'https://forms.example.test/requests/REQ-1323',
      '',
      '-- ',
      'CoForms of Harrowfield State University sent this because Position control is assigned to you.',
      'Choose which emails you get: https://forms.example.test/preferences',
    ].join('\n')
  )
})

test('SE-2 VT-3 the requester and the next person read the conditions of an approval', () => {
  const conditions = ['Order the ones with a back rest. (William Achterberg)']
  for (const effect of [ASSIGNMENT_EMAIL, COMPLETED_NOTIFICATION]) {
    const { html, text } = mailOf(effect, { facts: { ...FACTS, conditions } })
    expect(text).toMatch(/Conditions: +Order the ones with a back rest\. \(William Achterberg\)/)
    expect(html).toContain('Order the ones with a back rest.')
  }
})

test('SE-2 both bodies hold the same facts', () => {
  const { html, text } = mailOf(SENT_BACK_NOTIFICATION, {
    payload: { to: 'steven', step: 'request', comment: 'Add the grade' },
    facts: { ...FACTS, own: true, from: 'Position control', actor: 'Rebecca Stein' },
  })
  for (const said of [
    'Records Specialist',
    'Rebecca Stein returned your request for changes (Position control).',
    'Rebecca Stein wrote:',
    'Add the grade',
    'Open REQ-1323',
    'https://forms.example.test/requests/REQ-1323',
    'https://forms.example.test/preferences',
    'because you submitted this request.',
  ]) {
    expect(text, said).toContain(said)
    expect(html, said).toContain(said)
  }
})

test('SE-2 the subject names the need, then the request, and a long one leaves room for the day', () => {
  const act = { ...FACTS, actor: 'Rebecca Stein' }
  const subject = (effect: string, payload = {}, facts: MailFacts = act) =>
    mailOf(effect, { payload: { step: 'position_control', ...payload }, facts }).subject
  const name = 'REQ-1323 Records Specialist'
  expect(subject(ASSIGNMENT_EMAIL)).toBe(`Action needed: ${name}`)
  expect(mailOf(ASSIGNMENT_EMAIL, { eventType: 'task.reassigned@1', facts: act }).subject).toBe(
    `Assigned to you: ${name}`
  )
  expect(subject(SENT_BACK_NOTIFICATION)).toBe(`Returned for changes: ${name}`)
  expect(subject(ENDED_NOTIFICATION, { result: 'rejected' })).toBe(`Rejected: ${name}`)
  expect(subject(COMPLETED_NOTIFICATION)).toBe(`Completed: ${name}`)
  expect(subject(TAKEOVER_NOTIFICATION)).toBe(`Taken over: ${name}`)
  expect(subject(WITHDRAW_CANCEL_NOTIFICATION, {}, { ...act, closed: 'cancelled' })).toBe(
    `Cancelled: ${name}`
  )
  expect(subject(UNDO_NOTIFICATION)).toBe(`Undone: ${name}`)
  expect(subject(MENTION_EMAIL)).toBe(`Rebecca Stein mentioned you: ${name}`)
  expect(subject(UNROUTABLE_ALERT)).toBe(`No assignee: ${name}`)
  const dueAt = Date.UTC(2026, 11, 22, 22)
  expect(subject(ESCALATION_EMAIL, {}, { ...FACTS, dueAt })).toBe(`Overdue: ${name}, due Dec 22`)
  const long = subject(REMINDER_EMAIL, {}, { ...FACTS, subject: 'x'.repeat(160), dueAt })
  expect(long).toMatch(/^Reminder: REQ-1323 x+…, was due Dec 22$/)
  expect(long.length).toBeLessThan(110)
})

test('SE-2 SE-3 an email about late work says that it is late, in the subject and in the first line', () => {
  const outcomes = ['approve', 'reject']
  const late = { ...FACTS, outcomes, step: 'Manager approval', dueAt: Date.UTC(2026, 11, 22, 22) }
  const reminder = mailOf(REMINDER_EMAIL, { facts: late })
  expect(reminder.subject).toBe('Reminder: REQ-1323 Records Specialist, was due Dec 22')
  expect(reminder.text).toContain(
    'This request still waits for your approval (Manager approval). It is overdue since Dec 22.'
  )
  const asked = mailOf(REMINDER_EMAIL, { facts: { ...late, actor: 'Steven Cho' } })
  expect(asked.text).toContain(
    'Steven Cho reminds you that this request waits for your approval (Manager approval). It is overdue since Dec 22.'
  )
  // A task that goes to somebody else after its day comes late too.
  const given = mailOf(ASSIGNMENT_EMAIL, { eventType: 'task.reassigned@1', facts: late })
  expect(given.subject).toMatch(/, was due Dec 22$/)
  // Before the day nothing is late.
  const soon = mailOf(REMINDER_EMAIL, { facts: { ...late, dueAt: Date.UTC(2027, 0, 2, 22) } })
  expect(soon.subject).toMatch(/, due Jan 2$/)
  expect(soon.text).not.toContain('overdue')
})

test('SE-2 a time is in the zone of the organization and names it', () => {
  const facts = { ...FACTS, dueAt: Date.UTC(2027, 0, 2, 22) }
  const zurich = mailOf(REMINDER_EMAIL, { facts }, { ...SITE, timeZone: 'Europe/Zurich' })
  expect(zurich.text).toContain('Sat, Jan 2, 2027, 11:00 PM GMT+1')
})

test('I8 a reader who may not read the request gets its number and its form alone', () => {
  const { subject: _, ...known } = FACTS
  const mail = mailOf(TAKEOVER_NOTIFICATION, { facts: { ...known, actor: 'Lee Okafor' } })
  expect(mail.subject).toBe('Taken over: REQ-1323 Position request')
  expect(mail.text).not.toContain('Records Specialist')
})

test('VT-8 a comment for the people who decide says that it is for them', () => {
  const payload = { step: 'review', comment: 'Too high', audience: 'deciders' }
  const mail = mailOf(MENTION_EMAIL, { payload, facts: { ...FACTS, actor: 'Rebecca Stein' } })
  expect(mail.text).toContain('Only the people who decide on the request can read this comment.')
})

test('AG-2 a comment that an agent wrote for a person names both', () => {
  const mail = mailOf(MENTION_EMAIL, {
    payload: { step: 'review', comment: 'Two credits' },
    facts: { ...FACTS, actor: 'Rebecca Stein', agent: 'Desk helper' },
  })
  expect(mail.text).toContain('Rebecca Stein, through Desk helper, ')
})

test('#240 SE-2 the HTML body escapes what people wrote', () => {
  const mail = mailOf(SENT_BACK_NOTIFICATION, {
    payload: { step: 'request', comment: '<script>alert(1)</script>\nand "more"' },
    facts: { ...FACTS, subject: '<b>Bold</b>', organization: 'A & B' } as MailFacts,
  })
  expect(mail.text).toContain('> <script>alert(1)</script>\n> and "more"')
  expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;<br>and &quot;more&quot;')
  expect(mail.html).toContain('&lt;b&gt;Bold&lt;/b&gt;')
  expect(mail.html).not.toMatch(/<script|<b>/)
})

test('#240 SE-2 an unknown operation renders a generic message without its payload', () => {
  const mail = renderMail(
    {
      id: 'op-3:0',
      effect: 'send-something-new',
      recipient: 'person@example.test',
      payload: { to: 'principal-3', secret: 'restricted value' },
    },
    SITE
  )
  expect(mail.subject).toBe('Update: Request')
  expect(mail.text).toContain('https://forms.example.test/inbox')
  expect(`${mail.text}${mail.html}`).not.toMatch(/restricted value|something-new/)
})

test('#290 SE-2 a message without facts still names the form and the step, and leads to the request', () => {
  const mail = mailOf(ASSIGNMENT_EMAIL, {
    payload: { step: 'dept-chair' },
    flowSlug: 'course-overload',
    facts: {},
  })
  expect(mail.subject).toBe('Action needed: Course overload')
  expect(mail.text).toContain('This request needs your action (Dept chair).')
  expect(mail.text).toContain('https://forms.example.test/requests/instance-1')
  expect(`${mail.text}${mail.html}`).not.toContain('undefined')
})

test('#240 SE-1 a row without a resolved email address is refused', () => {
  const row = { id: 'op-4:0', effect: ASSIGNMENT_EMAIL, payload: { step: 'request' } }
  expect(() => renderMail(row, SITE)).toThrow(/no email address/)
})

test('DE-2 the configuration takes the time zone of the organization, and refuses an unknown one', () => {
  const load = (COFORMS_TIME_ZONE: string) =>
    loadConfig(new Map([['--config', ['/nowhere/coforms.toml']]]), { COFORMS_TIME_ZONE })
  expect(load('Europe/Zurich').timeZone).toBe('Europe/Zurich')
  expect(() => load('Mars/Olympus')).toThrow(/invalid timeZone: Mars\/Olympus/)
})

test('#240 SE-1 doctor reports a missing SMTP configuration as optional', async () => {
  const check = await checkMail(defaultConfig)
  expect(check.ok).toBe(true)
  expect(check.detail).toContain('not configured')
})

test('SE-2 I8 a person who may not read the request any more gets no word that somebody wrote', () => {
  for (const effect of [MENTION_EMAIL, SENT_BACK_NOTIFICATION, UNDO_NOTIFICATION]) {
    const entry: MailEntry = {
      id: 'op-1:0',
      effect,
      recipient: 'rebecca@example.test',
      payload: { to: 'rebecca', comment: 'His leave is medical.', reason: 'He is ill.' },
      instanceId: 'instance-1',
      facts: { number: 'REQ-1323', form: 'Position request', reason: 'He is ill.' },
    }
    const { text, html } = renderMail(withoutWords(entry), SITE)
    expect(text).toContain('REQ-1323')
    expect(`${text}${html}`).not.toMatch(/medical|ill\./)
  }
})

// Issue #318, AS-8, SE-2, SE-5: a task of a person who is away goes to both, and says for whom.
const UNTIL = Date.UTC(2027, 0, 6, 4, 59)

test('#318 AS-8 the email to a stand-in says for whom they act, until when and in whose name', () => {
  const facts = { ...FACTS, outcomes: ['approve', 'reject'], awayUntil: UNTIL }
  const theirs = mailOf(ASSIGNMENT_EMAIL, { facts: { ...facts, standsFor: 'Ruth Okafor' } })
  expect(theirs.subject).toBe('Approval needed for Ruth Okafor: REQ-1323 Records Specialist')
  expect(theirs.text).toContain('Steven Cho asks for Ruth Okafor’s approval')
  expect(theirs.text).toContain(
    'You stand in for Ruth Okafor until Jan 5. You act in your own name, and the history names you both.'
  )
  expect(theirs.text).toContain('is assigned to Ruth Okafor and you stand in.')
  const own = mailOf(ASSIGNMENT_EMAIL, { facts: { ...facts, standIn: 'Dana Lin' } })
  expect(own.subject).toBe('Approval needed: REQ-1323 Records Specialist')
  expect(own.text).toContain('You are away until Jan 5, so Dana Lin has this task too.')
  const reminder = mailOf(REMINDER_EMAIL, { facts: { ...facts, standsFor: 'Ruth Okafor' } })
  expect(reminder.subject).toBe('Reminder for Ruth Okafor: REQ-1323 Records Specialist')
  expect(reminder.text).toContain('still waits for Ruth Okafor’s approval')
})

test('#318 AS-8 the requester reads who decided, and for whom', () => {
  const facts = { ...FACTS, own: true, actor: 'Dana Lin', actorFor: 'Ruth Okafor' }
  const mail = mailOf(ENDED_NOTIFICATION, { payload: { result: 'rejected' }, facts })
  expect(mail.text).toContain('Dana Lin (for Ruth Okafor) rejected your request')
})

test('#318 AS-8 SE-5 the two ends of an absence and a stand-in who left each have one message', () => {
  const site = { payload: {}, instanceId: undefined, flowSlug: undefined }
  const started = mailOf(STAND_IN_STARTED, {
    ...site,
    facts: {
      person: 'Ruth Okafor',
      awayUntil: UNTIL,
      reason: 'Call me about the lab.',
      requests: [['REQ-7', 'Lab chairs, Approval']],
      more: 2,
    },
  })
  expect(started.subject).toBe('You stand in for Ruth Okafor until Jan 5')
  expect(started.text).toContain('3 requests wait now.')
  expect(started.text).toContain('Ruth Okafor wrote:\n> Call me about the lab.')
  expect(started.text).toMatch(/REQ-7: +Lab chairs, Approval\nAnd: +2 more/)
  expect(started.text).toContain('https://forms.example.test/inbox')
  const over = mailOf(ABSENCE_OVER, {
    ...site,
    facts: { standIn: 'Dana Lin', awayFrom: Date.UTC(2026, 11, 14, 17), awayUntil: UNTIL },
  })
  expect(over.subject).toBe('Your absence is over: no decisions for you')
  expect(over.text).toContain('Dana Lin stood in for you from Dec 14 to Jan 5')
  const gone = { standIn: 'Dana Lin', person: 'Ruth Okafor', awayUntil: UNTIL }
  const mine = mailOf(STAND_IN_GONE, {
    ...site,
    payload: { to: 'ruth', person: 'ruth' },
    facts: gone,
  })
  expect(mine.text).toContain('https://forms.example.test/preferences/away')
  const admin = mailOf(STAND_IN_GONE, {
    ...site,
    payload: { to: 'ada', person: 'ruth' },
    facts: gone,
  })
  expect(admin.subject).toBe('Nobody stands in for Ruth Okafor')
  expect(admin.text).toContain('https://forms.example.test/people/ruth')
})

test('#318 AS-8 I10 the owner of a form reads why nobody can act while a person is away', () => {
  const facts = { ...FACTS, person: 'Ruth Okafor', standIn: 'Dana Lin', awayUntil: UNTIL }
  expect(mailOf(UNROUTABLE_ALERT, { facts }).text).toContain(
    'Ruth Okafor is away until Jan 5, and Dana Lin, who stands in, submitted it'
  )
})
