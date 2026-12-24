import { afterAll, beforeAll, expect, test } from 'vitest'
import type { InstanceView, TimelineEntry } from '../interface/client/client.js'
import { openMenu, SHOWS } from '../tools/ui/parts.js'
import { type RequestScreen, requestScreen } from '../tools/ui/request.js'
import { connected, evidence, must, openStory, type Seat, type Story } from './stage.js'

// ADR 0025, SCREENS.md 3.2, S09, S10, S11, S13, S14, S15, S16, AS-2, AS-3,
// AC-4, AC-5, WF-3, WF-4, WF-5, VT-2, VT-3, VT-5, RT-1, RT-2, OU-1, I4, I5, I8,
// A4: what people do with a request, on the request screen in Chromium against
// a real server. The assertions are those of takeover, send-back, withdraw,
// timeline, tracker, realtime-ui and pdf.test.ts; their API parts stay there.
// Where the old page said a sentence, SCREENS.md says other words, and the
// state that the engine gives stands beside them in a `data-` attribute.

let story: Story | undefined
let failed: unknown

beforeAll(async () => {
  try {
    story = await openStory('web_request')
  } catch (error) {
    failed = error
  }
}, 180_000)

afterAll(() => story?.stop())

const stage = (): Story => {
  if (story === undefined) throw failed ?? new Error('integration: the story did not start')
  return story
}

type Actor = Seat & { readonly screen: RequestScreen }

/** Run a test with people at their own browsers, and expect that no page broke. */
async function people<const K extends keyof Story['cast']>(
  roles: readonly K[],
  body: (seats: Readonly<Record<K, Actor>>) => Promise<void>,
  options: Parameters<Story['seat']>[1] = {}
): Promise<void> {
  const { cast, seat, origin } = stage()
  const seats: Partial<Record<K, Actor>> = {}
  try {
    for (const role of roles) {
      const taken = await seat(cast[role].id, options)
      seats[role] = { ...taken, screen: requestScreen(taken.page, origin) }
    }
    await body(seats as Record<K, Actor>)
    for (const role of roles) {
      expect((seats[role] as Actor).faults, `${role}: the page broke`).toEqual([])
    }
  } catch (error) {
    await evidence(Object.values<Actor | undefined>(seats))
    throw error
  } finally {
    for (const role of roles) await seats[role]?.close()
  }
}

const read = (actor: Actor, id: string): Promise<InstanceView> =>
  actor.api.get<InstanceView>(`/instances/${id}`)

test('S09 S14 VT-2 AS-2 the advisor reads where a request stands, claims it and approves it', async () => {
  const { request, cast } = stage()
  const id = await request('advisor')
  await people(['advisor', 'starter'], async ({ advisor, starter }) => {
    const { screen } = advisor
    await screen.open(id)
    // Waiting to be opened, and by whom (S14): the state, the step and the way on.
    expect(await screen.status()).toEqual({ key: 'waiting', words: 'Waiting' })
    expect(await screen.facts()).toContain('Step 2 of 4: Advisor')
    expect(await screen.facts()).toContain(cast.starter.displayName)
    expect(await screen.steps()).toEqual([
      ['request', 'completed'],
      ['advisor', 'unopened'],
      ['chair', 'not-reached'],
      ['registrar', 'not-reached'],
    ])
    await screen.claim()
    await screen.becomes('in-review')
    await screen.stepIs('advisor', 'opened')
    expect((await read(advisor, id)).status.holder).toBe(cast.advisor.id)
    expect(await screen.outcomes(), 'an advisor approves or returns, no more').toEqual(['approve'])
    expect(await screen.mayReturn()).toBe(true)

    await screen.decide('approve')
    // The chair step is skipped for two credits, so the registrar is next (WF-1).
    await screen.stepIs('advisor', 'completed')
    await screen.stepIs('chair', 'skipped')
    await screen.stepIs('registrar', 'unopened')
    await screen.toast.waitFor()
    expect(await screen.toast.innerText()).toMatch(/approved/i)
    expect(await screen.outcomes(), 'the advisor has decided').toEqual([])
    expect(await screen.mayClaim(), 'the advisor is no registrar').toBe(false)

    // The person who asked reads the same steps and is offered no decision (A9, I8).
    await starter.screen.open(id)
    expect(await starter.screen.steps()).toEqual([
      ['request', 'completed'],
      ['advisor', 'completed'],
      ['chair', 'skipped'],
      ['registrar', 'unopened'],
    ])
    expect(await starter.screen.mayClaim()).toBe(false)
    expect(await starter.screen.outcomes()).toEqual([])
    expect(await starter.screen.mayReturn()).toBe(false)
  })
}, 120_000)

test('S11 WF-3 VT-3 I8 the advisor returns a request with a reason, and loses the draft it becomes', async () => {
  const { request, cast } = stage()
  const id = await request('advisor')
  const REASON = 'The credit count is missing.'
  await people(['advisor', 'starter'], async ({ advisor, starter }) => {
    const { screen, page } = advisor
    await screen.open(id)
    await screen.claim()
    const back = await screen.openReturn()
    expect(await page.getByRole('radio').count(), 'the one earlier step').toBe(1)
    expect(await page.getByRole('radio', { name: 'Request' }).isChecked()).toBe(true)
    // No return without a reason: the button waits for the words (WF-3).
    expect(await back.action.isDisabled()).toBe(true)
    await back.write('   ')
    expect(await back.action.isDisabled(), 'white space is no reason').toBe(true)
    await back.write(REASON)
    await back.send()

    // A returned request is the private draft of the requester (ADR 0014, D1).
    await screen.closedTo.waitFor()
    expect((await advisor.api.call('GET', `/instances/${id}`)).status).toBe(403)

    await starter.screen.open(id)
    expect(await starter.screen.status()).toEqual({ key: 'returned', words: 'Returned' })
    await starter.screen.banner(/returned this for changes/).waitFor()
    await starter.screen.banner(REASON).waitFor()
    expect(await starter.screen.mayClaim(), 'a draft is not claimed').toBe(false)
    expect(await starter.screen.mayReturn()).toBe(false)
    expect((await read(starter, id)).notes).toContainEqual({
      step: 'request',
      from: 'advisor',
      actor: cast.advisor.id,
      comment: REASON,
    })

    // The requester submits again (the draft screen is another suite), and the
    // advisor finds the reason in the history when it comes back.
    const { version } = await read(starter, id)
    await must(
      starter.api.act('instance.submitted@1', { instanceId: id, version, values: { credits: 2 } })
    )
    await screen.open(id, 'activity')
    await screen.event('step.sent-back@1').getByText(REASON).waitFor()
    await screen.claim()
    await screen.show('overview')
    await screen.decide('approve')
    await screen.stepIs('registrar', 'unopened')
  })
}, 120_000)

test('S13 WF-4 WF-5 AC-5 the requester withdraws, the reader cancels, and each takes it back', async () => {
  const { request, cast, sql } = stage()
  const mine = await request('advisor')
  const other = await request('registrar')
  await people(['starter', 'reader'], async ({ starter, reader }) => {
    const { screen } = starter
    await screen.open(mine)
    const offered = await screen.actions()
    expect(offered).toContain('Withdraw…')
    expect(offered, 'the requester holds no instance.cancel').not.toContain('Cancel request…')
    await screen.withdraw('Dropped a class')
    await screen.becomes('withdrawn')
    await screen.banner(/^Withdrawn by you/).waitFor()
    await screen.banner('Dropped a class').waitFor()
    expect(await screen.outcomes(), 'no outcome is offered').toEqual([])
    expect(await screen.mayClaim()).toBe(false)
    const closed = await read(starter, mine)
    expect(closed).toMatchObject({
      withdrawal: 'withdrawn',
      closedBy: cast.starter.id,
      closeReason: 'Dropped a class',
      undoUntil: (closed.closedAt ?? 0) + 24 * 3_600_000,
    })
    const started = async () =>
      (await starter.api.get<{ instanceId: string }[]>('/inbox?tab=started')).map(
        (item) => item.instanceId
      )
    expect(await started(), 'a closed request leaves the inbox (I4)').not.toContain(mine)

    await screen.reopen()
    await screen.becomes('waiting')
    await expect.poll(() => screen.mayReopen.count(), { timeout: SHOWS }).toBe(0)
    expect(await started()).toContain(mine)

    // The reader holds instance.cancel and did not start it (AC-1, AC-5).
    await reader.screen.open(other)
    const theirs = await reader.screen.actions()
    expect(theirs).toContain('Cancel request…')
    expect(theirs, 'the reader is not the requester').not.toContain('Withdraw…')
    await reader.screen.cancel('Already submitted as another request')
    await reader.screen.becomes('cancelled')
    await reader.screen.banner(/^Cancelled by you/).waitFor()
    expect(sql(`select withdrawal, closed_by from instances where id = '${other}'`)).toEqual([
      `cancelled\t${cast.reader.id}`,
    ])

    // A cancellation from an old view is refused and appends nothing (I5).
    const stale = await reader.api.act('instance.undone@1', { instanceId: other, version: 0 })
    expect(stale.status).toBe(409)
    // The requester sees who closed it and why, and is offered no way back.
    await starter.screen.open(other)
    await starter.screen.banner(`Cancelled by ${cast.reader.displayName}`).waitFor()
    expect(await starter.screen.mayReopen.count()).toBe(0)

    await reader.screen.reopen()
    await reader.screen.stepIs('registrar', 'unopened')
    expect(await reader.screen.mayClaim(), 'the reader is no registrar (AS-1)').toBe(false)
  })
}, 120_000)

test('S10 AS-3 WF-5 a colleague takes over after the idle time, not before, and the first holder reads why', async () => {
  const { request, cast } = stage()
  const id = await request('registrar')
  await people(['ana', 'lee'], async ({ ana, lee }) => {
    // Claimed two idle periods ago: the operation carries the time (AS-3).
    const { version } = await read(ana, id)
    const early = await request('registrar')
    await must(
      ana.api.act('step.claimed@1', {
        instanceId: early,
        expectedVersion: (await read(ana, early)).version,
      })
    )
    const claimed = await ana.api.call('POST', '/operations', {
      id: crypto.randomUUID(),
      type: 'step.claimed@1',
      at: Date.now() - 120_000,
      actor: cast.ana.id,
      payload: { instanceId: id, expectedVersion: version },
    })
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(201)

    // Before the idle time the menu says from when, and the engine refuses (AS-3, A9).
    await lee.screen.open(early)
    expect(await lee.screen.facts()).toContain('Step 3 of 3: Registrar')
    const menu = await openMenu(lee.page, 'More actions')
    const later = menu.getByRole('menuitem', { name: /^Take over from / })
    expect(await later.getAttribute('aria-disabled')).toBe('true')
    await lee.page.keyboard.press('Escape')
    const refused = await lee.api.act('step.taken-over@1', {
      instanceId: early,
      expectedVersion: (await read(lee, early)).version,
      reason: 'She is on leave',
    })
    expect(refused.status).not.toBe(201)
    expect((await read(lee, early)).status.holder, 'the idle time still runs').toBe(cast.ana.id)

    await lee.screen.open(id)
    expect(await lee.screen.mayClaim(), 'somebody holds it').toBe(false)
    await lee.screen.takeOver('She is on leave')
    await expect
      .poll(async () => (await read(lee, id)).status.holder, { timeout: SHOWS })
      .toBe(cast.lee.id)
    expect(await lee.screen.outcomes(), 'who holds it decides').toEqual(['approve'])
    expect(await lee.screen.actions(), 'nobody takes over from themselves').not.toContain(
      'Take over…'
    )
    const inbox = async (actor: Actor) =>
      (await actor.api.get<{ instanceId: string }[]>('/inbox?tab=my')).map(
        (item) => item.instanceId
      )
    expect(await inbox(ana)).not.toContain(id)
    expect(await inbox(lee)).toContain(id)

    // The history says who, and why; the one who took it undoes it (WF-5).
    await lee.screen.show('activity')
    const taken = lee.screen.event('step.taken-over@1')
    await taken.getByText('She is on leave').waitFor()
    await lee.screen.undo('She is back')
    await lee.page
      .locator('[data-timeline-type="step.taken-over@1"][data-timeline-undone]')
      .waitFor()
    expect((await read(lee, id)).status.holder).toBe(cast.ana.id)
  })
}, 120_000)

test('S16 WF-5 I4 an approval is undone with a reason, and the history keeps both', async () => {
  const { request, cast } = stage()
  const id = await request('advisor')
  await people(['advisor'], async ({ advisor }) => {
    const { screen, page } = advisor
    await screen.open(id)
    await screen.claim()
    await screen.decide('approve')
    await screen.stepIs('registrar', 'unopened')
    await screen.show('activity')
    await screen.undo('Approved the wrong request')
    await page
      .locator('[data-news]', {
        hasText: 'Your decision was undone. This is waiting on you again.',
      })
      .waitFor()
    await page.locator('[data-timeline-type="step.completed@1"][data-timeline-undone]').waitFor()
    await screen.event('event.undone@1').getByText('Approved the wrong request').waitFor()
    await screen.show('overview')
    await screen.stepIs('advisor', 'opened')
    expect((await read(advisor, id)).status).toMatchObject({
      currentStep: 'advisor',
      holder: cast.advisor.id,
    })
    // The undone approval can be made again.
    await screen.decide('approve')
    await screen.stepIs('registrar', 'unopened')
  })
}, 120_000)

test('S15 VT-5 I4 I8 the audit log is the log of the request in order, and the changes of the form need their scope', async () => {
  const { seeded } = stage()
  const id = seeded('registrar')
  await people(['reader', 'starter'], async ({ reader, starter }) => {
    const { screen, page } = reader
    const own = await reader.api.get<readonly TimelineEntry[]>(`/instances/${id}/timeline`)
    await screen.open(id, 'activity')
    await screen.auditLog()
    const shown = await screen.history()
    expect(shown.map((event) => event.seq)).toEqual(own.map((event) => event.seq).reverse())
    expect(
      shown.map((event) => event.type).filter((type) => type === 'instance.submitted@1')
    ).toHaveLength(1)
    await screen.withFormChanges()
    await page.locator('[data-timeline-type="config.definition.published@1"]').first().waitFor()
    const all = await screen.history()
    expect(all.length).toBeGreaterThan(own.length)
    const order = all.map((event) => event.seq)
    expect(order, 'one global order (I4)').toEqual([...order].sort((a, b) => b - a))

    // The requester holds no instance.timeline on the form: the server refuses (I8).
    const refused = await starter.api.call('GET', `/instances/${id}/timeline?includeChanges=1`)
    expect(refused.status).toBe(403)
  })
}, 120_000)

test('RT-1 RT-2 A4 two people look at one request: each sees the other, and a claim shows at once', async () => {
  const { request, cast } = stage()
  const id = await request('advisor')
  await people(['starter', 'advisor'], async ({ starter, advisor }) => {
    await starter.screen.open(id)
    expect(await connected(starter.page), 'the socket is the first rung').toBe('live')
    await advisor.screen.open(id)
    expect(await connected(advisor.page)).toBe('live')
    await starter.screen.present.waitFor()
    expect(await starter.screen.present.getAttribute('title')).toContain(cast.advisor.displayName)
    await advisor.screen.present.waitFor()
    expect(await advisor.screen.present.getAttribute('title')).toContain(cast.starter.displayName)

    // Nobody touches the page of the requester: it reads the change itself.
    await advisor.screen.claim()
    await starter.screen.stepIs('advisor', 'opened')
    await starter.screen.becomes('in-review')
  })
}, 120_000)

test('I5 A4 a decision on an old view is refused beside the button, and the comment stays', async () => {
  const { request, cast } = stage()
  const id = await request('registrar')
  await people(
    ['ana', 'lee'],
    async ({ ana, lee }) => {
      await ana.screen.open(id)
      await ana.screen.claim()
      await ana.screen.comment('The seats are there.')
      // The page of Ana hears nothing while her colleague acts.
      await ana.page.route('**/api/v1/instances/**', (route) =>
        route.request().method() === 'GET' ? route.abort() : route.continue()
      )
      const { version } = await read(ana, id)
      await must(ana.api.act('task.released@1', { instanceId: id, version }))
      await must(lee.api.act('step.claimed@1', { instanceId: id, expectedVersion: version + 1 }))
      await ana.screen.decide('approve')
      await ana.screen.refusal.waitFor()
      expect(await ana.page.locator('[data-outcome-comment]').inputValue()).toBe(
        'The seats are there.'
      )
      expect((await read(lee, id)).status).toMatchObject({ holder: cast.lee.id })
      expect((await read(lee, id)).status.state, 'nothing was appended').not.toBe('done')
      // The worker answers for the page and cannot be cut off, so it stays out.
    },
    { serviceWorkers: 'block' }
  )
}, 120_000)

test('OU-1 the request offers its PDF, which the reader may read', async () => {
  const { seeded, origin } = stage()
  const id = seeded('registrar')
  await people(['starter'], async ({ starter }) => {
    await starter.screen.open(id)
    const href = await starter.screen.pdf.getAttribute('href')
    expect(href).toContain(`/api/v1/instances/${id}/pdf`)
    const answer = await starter.page.request.get(new URL(href ?? '', origin).toString())
    expect(answer.status()).toBe(200)
    expect(answer.headers()['content-type']).toContain('application/pdf')
    expect((await answer.body()).subarray(0, 5).toString()).toBe('%PDF-')
  })
}, 120_000)
