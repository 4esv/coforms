import { afterAll, beforeAll, expect, test } from 'vitest'
import type {
  AccessCheck,
  DeactivationPreview,
  FlowPerformance,
  InboxPage,
  InstanceView,
  MailPage,
  Report,
  Session,
  SubmissionList,
} from '../interface/client/client.js'
import { type Demo, startDemo } from './demo.js'

// VT-1, VT-9, SE-1, AC-1, AS-2, I8, DE-4: what the screens read about the work
// of a whole organization, through the real server and PostgreSQL.

let demo: Demo

beforeAll(async () => {
  demo = await startDemo('workreads', ['--organization', 'Test University'])
}, 120_000)

afterAll(() => demo?.stop())

test('VT-1 AC-4 the inbox answers rows with what the person may do, and counts every tab', async () => {
  const james = await demo.person('James Caldwell')
  const assigned = await james.get<InboxPage>('/inbox/requests')
  const available = await james.get<InboxPage>('/inbox/requests?tab=available&limit=3')
  expect(assigned.counts).toEqual(available.counts)
  expect(assigned.items).toHaveLength(assigned.counts.assigned)
  expect(available.total).toBe(available.counts.available)
  expect(available.items).toHaveLength(3)
  expect(available.items.every((row) => row.canClaim && row.holder === undefined)).toBe(true)
  // The order is by due time, and the next page goes on behind this one.
  const next = await james.get<InboxPage>(
    `/inbox/requests?tab=available&limit=3&cursor=${available.nextCursor}`
  )
  const due = [...available.items, ...next.items].map((row) => row.dueAt ?? Infinity)
  expect(due).toEqual([...due].sort((a, b) => a - b))
  // The row says what the request itself says.
  for (const row of [...assigned.items, ...available.items]) {
    const view = await james.get<InstanceView>(`/instances/${row.id}`)
    expect(row.allowedOutcomes, row.number).toEqual(view.allowedOutcomes)
    expect(row.stepLabel).toBe(view.stepLabel)
    expect(row.outcomeLabels).toEqual(view.outcomeLabels)
    // What it is worth is one number in the list and on the request (FM-1).
    const amounts = view.fields.flatMap(({ key, control }) => {
      const value = view.values[key]
      return control === 'money' && typeof value === 'number' ? [value] : []
    })
    expect(row.amount?.value ?? 0, row.number).toBe(Math.max(0, ...amounts))
  }
  expect(assigned.items.some((row) => row.amount?.currency === 'USD')).toBe(true)
  // The old tabs count the same work.
  const mine = await james.get<readonly unknown[]>('/inbox?tab=my')
  const free = await james.get<readonly unknown[]>('/inbox?tab=available')
  const { assigned: all, returned } = assigned.counts
  expect(mine.length + free.length).toBe(all - returned)
  // "Assigned to me" is one number: the list says the same as the inbox.
  const list = await james.get<InboxPage>('/instances?assignee=me&limit=1')
  expect(list.total).toBe(all)
  // A filter narrows the counts too.
  const one = await james.get<InboxPage>('/inbox/requests?flow=purchase-requisition')
  expect(one.items.every((row) => row.flowSlug === 'purchase-requisition')).toBe(true)
  expect(one.counts.available).toBeLessThanOrEqual(assigned.counts.available)
  await james.get('/inbox/requests?tab=nobody', 400)
  await james.get('/inbox/requests?limit=0', 400)
})

test('WF-3 VT-1 a request that comes back is in the tab for it', async () => {
  const james = await demo.person('James Caldwell')
  const { items } = await james.get<InboxPage>(
    '/inbox/requests?tab=available&flow=purchase-requisition'
  )
  const row = items.find((each) => each.allowedOutcomes.includes('send_back'))
  if (row === undefined) throw new Error('nothing to return')
  const view = async () => james.get<InstanceView>(`/instances/${row.id}`)
  const claimed = await james.post('step.claimed@1', {
    instanceId: row.id,
    expectedVersion: (await view()).version,
  })
  expect(claimed.status).toBe(201)
  const back = await james.post('step.sent-back@1', {
    instanceId: row.id,
    to: 'request',
    comment: 'Please name the building.',
    version: (await view()).version,
  })
  expect(back.status, await back.clone().text()).toBe(201)
  const starter = await demo.person(row.starter.displayName)
  const returned = await starter.get<InboxPage>('/inbox/requests?tab=returned')
  expect(returned.items.map((each) => each.id)).toContain(row.id)
  const assigned = await starter.get<InboxPage>('/inbox/requests')
  expect(assigned.items.map((each) => each.id)).toContain(row.id)
  const list = await starter.get<InboxPage>('/instances?assignee=me')
  expect(list.items.map((each) => each.id)).toContain(row.id)
})

test('DE-2 VT-11 the session says whose product this is and what waits', async () => {
  const roles = {
    'Eric Halvorsen': 'Administrator',
    'Angela Whitfield': 'Form owner',
    'Diane Kaplan': 'Approver',
    'Monica Alvarez': 'Member',
  }
  for (const [name, role] of Object.entries(roles)) {
    const someone = await demo.person(name)
    const session = await someone.get<Session>('/session')
    expect(session).toMatchObject({
      organization: 'Test University',
      role,
      features: { mail: false, demo: true },
      version: expect.stringMatching(/^\d/),
    })
    expect(session.limits?.fileBytes).toBe(20 * 1024 * 1024)
    expect(session.limits?.fileExtensions).toContain('.pdf')
    const { counts } = await someone.get<InboxPage>('/inbox/requests')
    expect(session.inbox, name).toBe(counts.assigned)
    const { unread } = await someone.get<{ unread: number }>('/notifications/count')
    expect(session.unread, name).toBe(unread)
  }
})

test('ADR 0032 a list names the steps as the form does', async () => {
  const monica = await demo.person('Monica Alvarez')
  const { items } = await monica.get<SubmissionList>('/instances?limit=5')
  expect(items.length).toBeGreaterThan(0)
  for (const row of items) for (const step of row.steps) expect(step.label).toBeDefined()
})

test('VT-9 I8 the report over all forms agrees with the report of each', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const [from, to] = ['2020-01-01', new Date().toISOString().slice(0, 10)]
  const recent = await eric.get<Report>('/reports/overview')
  expect(recent.to - recent.from).toBe(90 * 24 * 3_600_000)
  expect(recent.previous.to).toBe(recent.from)
  expect(recent.before.submitted).toBeGreaterThan(0)
  await eric.get(`/reports/overview?from=${from}&to=${to}`, 400)
  const start = new Date(Date.now() - 300 * 24 * 3_600_000).toISOString().slice(0, 10)
  const report = await eric.get<Report>(`/reports/overview?from=${start}&to=${to}`)
  expect(report.forms).toHaveLength(10)
  for (const form of report.forms) {
    expect(form.partial).toBe(false)
    const { totals } = await eric.get<FlowPerformance>(
      `/flows/${form.slug}/performance?from=${start}&to=${to}`
    )
    expect(form.submitted, form.slug).toBe(totals.started)
    expect(form.completed + form.rejected, form.slug).toBe(totals.finished)
    expect(form.open, form.slug).toBe(totals.open)
    expect(form.time, form.slug).toEqual(totals.endToEnd)
  }
  for (const key of ['submitted', 'completed', 'open', 'overdue'] as const) {
    const sum = report.forms.reduce((total, form) => total + form[key], 0)
    expect(report.totals[key], key).toBe(sum)
  }
  expect(report.steps.length).toBeGreaterThan(0)
  expect(report.steps[0]?.label).toBeDefined()
  expect(report.people.some((person) => person.decided > 0)).toBe(true)

  const one = await eric.get<Report>('/reports/overview?flow=purchase-requisition')
  expect(one.forms.map((form) => form.slug)).toEqual(['purchase-requisition'])

  // A person counts what they may read, and the numbers say that this is a part.
  const monica = await demo.person('Monica Alvarez')
  const own = await monica.get<Report>(`/reports/overview?from=${start}&to=${to}`)
  expect(own.totals.submitted).toBeLessThan(report.totals.submitted)
  expect(own.forms.every((form) => form.partial)).toBe(true)
})

test('SE-1 I8 the delivery of email is a list for the people who answer for it', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const page = await eric.get<MailPage>('/admin/mail?limit=20')
  expect(page.items).toHaveLength(20)
  expect(page.items[0]).toMatchObject({
    label: expect.any(String),
    to: { displayName: expect.any(String), email: expect.stringContaining('@example.org') },
    request: { number: expect.stringMatching(/^REQ-/), flowTitle: expect.any(String) },
  })
  const next = await eric.get<MailPage>(`/admin/mail?limit=20&before=${page.nextBefore}`)
  const both = [...page.items, ...next.items]
  expect(new Set(both.map((mail) => mail.id)).size).toBe(40)
  expect(both.map((mail) => mail.createdAt)).toEqual(
    both.map((mail) => mail.createdAt).sort((a, b) => b - a)
  )
  // The history of the demo sent nothing.
  const { suppressed } = page.counts
  expect(page.counts).toEqual({ queued: page.counts.queued, sent: 0, failed: 0, suppressed })
  const [first] = page.items
  if (first?.request === undefined || first.to === undefined) throw new Error('no message')
  const number = first.request.number
  const one = await eric.get<MailPage>(`/admin/mail?request=${number}&template=${first.template}`)
  expect(one.items.every((mail) => mail.request?.number === number)).toBe(true)
  const named = encodeURIComponent(first.to.displayName.toUpperCase())
  const found = await eric.get<MailPage>(`/admin/mail?q=${named}`)
  expect(found.items.every((mail) => mail.to?.displayName === first.to?.displayName)).toBe(true)
  for (const wrong of ['status=lost', 'limit=0', 'from=yesterday', 'before=7']) {
    await eric.get(`/admin/mail?${wrong}`, 400)
  }

  const old = await eric.get<MailPage>('/admin/mail?status=suppressed&limit=1')
  const id = old.items[0]?.id ?? ''
  const path = `/admin/mail/${encodeURIComponent(id)}/resend`
  const again = await eric.send('POST', path)
  expect(again.status, await again.clone().text()).toBe(200)
  expect(await again.json()).toMatchObject({ status: 'queued', attempts: 0 })
  expect((await eric.send('POST', path)).status).toBe(409)
  expect((await eric.send('POST', '/admin/mail/none/resend')).status).toBe(404)

  // The owner of the purchase form reads its email and no other.
  const angela = await demo.person('Angela Whitfield')
  const own = await angela.get<MailPage>('/admin/mail?limit=200')
  const flows = new Set(own.items.map((mail) => mail.request?.flowSlug))
  expect(flows.has('purchase-requisition')).toBe(true)
  expect(flows.has('contract-review')).toBe(false)
  const monica = await demo.person('Monica Alvarez')
  await monica.get('/admin/mail', 403)
  expect((await monica.send('POST', path)).status).toBe(403)
})

test('AC-1 AC-4 I8 the access check names the grant behind each right', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const james = await demo.person('James Caldwell')
  const path = `/admin/access?person=${james.id}&flow=purchase-requisition`
  const check = await eric.get<AccessCheck>(path)
  expect(check.person.displayName).toBe('James Caldwell')
  const right = (scope: string) => check.abilities.find((each) => each.scope === scope)
  expect(right('instance.start')).toMatchObject({
    label: 'Start a request',
    allowed: true,
    sources: [{ via: 'group' }],
  })
  expect(right('instance.start')?.sources[0]?.principal.displayName).not.toMatch(/^[0-9a-f]{8}-/)
  expect(right('flow.build')).toMatchObject({ allowed: false, sources: [] })
  const review = check.steps.find((step) => step.key === 'procurement_review')
  expect(review).toMatchObject({ label: 'Procurement review', assigned: 'yes' })
  expect(review?.outcomes.find((each) => each.outcome === 'send_back')).toMatchObject({
    label: 'Return for changes',
    allowed: true,
    sources: [{ via: 'team', principal: { displayName: 'procurement' } }],
  })
  expect(check.steps.find((step) => step.key === 'finance_approval')?.assigned).toBe('no')
  // Everybody may ask about themselves and nobody else.
  expect(await james.get<AccessCheck>('/admin/access?person=me&flow=purchase-requisition')).toEqual(
    check
  )
  await james.get(`/admin/access?person=${eric.id}&flow=purchase-requisition`, 403)
  await eric.get(`/admin/access?person=${james.id}&flow=nothing`, 404)
  await eric.get(`/admin/access?person=nobody&flow=purchase-requisition`, 404)
  await eric.get('/admin/access?person=me', 400)
})

test('ID-5 I4 the preview of a deactivation says what happens and changes nothing', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const robert = await demo.person('Robert Lindqvist')
  await robert.get(`/admin/users/${robert.id}/deactivation`, 403)
  await eric.get('/admin/users/nobody/deactivation', 404)
  const path = `/admin/users/${robert.id}/deactivation`
  const before = await eric.get<{ seq: number }>('/instances?limit=1')
  const preview = await eric.get<DeactivationPreview>(path)
  expect((await eric.get<{ seq: number }>('/instances?limit=1')).seq).toBe(before.seq)
  expect(preview.refused).toBeUndefined()
  expect(preview.tasks.length).toBeGreaterThan(0)
  expect(preview.reports).toBeGreaterThan(0)
  // The ones that would be stuck come first.
  const others = preview.tasks.map((task) => task.others)
  expect(others).toEqual([...others].sort((a, b) => a - b))
  const held = preview.tasks.filter((task) => task.role !== 'may-take')
  const done = await eric.send('POST', `/admin/users/${robert.id}/deprovision`)
  expect(done.status, await done.clone().text()).toBe(200)
  const { released } = (await done.json()) as { released: { instanceId: string }[] }
  const holds = held.filter((task) => task.role === 'holds').map((task) => task.request.id)
  expect(released.map((task) => task.instanceId).sort()).toEqual([...holds].sort())
})
