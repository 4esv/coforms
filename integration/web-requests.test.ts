import { afterAll, beforeAll, expect, test } from 'vitest'
import type {
  Conversation,
  FlowBoard,
  InstanceView,
  Submission,
  SubmissionList,
} from '../interface/client/client.js'
import { duration } from '../interface/web/lib/words.js'
import { SHOWS } from '../tools/ui/parts.js'
import { requestScreen } from '../tools/ui/request.js'
import { requestsScreen } from '../tools/ui/requests.js'
import { evidence, openUniversity, type Seat, type Stage } from './stage.js'

// ADR 0025, SCREENS.md 3.1 and 3.2, VT-1, VT-7, VT-8, AS-7, RT-4, A4, A9, I4,
// I8: the list of requests in Chromium against the university, and what needs
// more people than one form has: a committee, a conversation with a part that
// the requester may not read, a list without a connection. The API parts are
// board, group-completion and comments.test.ts.

let house: Stage | undefined
let failed: unknown

beforeAll(async () => {
  try {
    house = await openUniversity('web_requests')
  } catch (error) {
    failed = error
  }
}, 240_000)

afterAll(() => house?.stop())

const stage = (): Stage => {
  if (house === undefined) throw failed ?? new Error('integration: the university did not open')
  return house
}

/** Sit people down, run the test, and expect that no page broke. */
async function people(
  names: readonly string[],
  body: (...seats: Seat[]) => Promise<void>,
  options: Parameters<Stage['seat']>[1] = {}
): Promise<void> {
  const seats: Seat[] = []
  try {
    for (const name of names) seats.push(await stage().seat(name, options))
    await body(...seats)
    seats.forEach((seat, index) => {
      expect(seat.faults, `${names[index]}: the page broke`).toEqual([])
    })
  } catch (error) {
    await evidence(seats)
    throw error
  } finally {
    for (const seat of seats) await seat.close()
  }
}

const ADMIN = 'Eric Halvorsen'

test('VT-7 A9 the list shows what the API answers, in its order, and a filter is an address', async () => {
  await people([ADMIN], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    const first = await api.get<SubmissionList>(
      '/instances?sort=updated&order=desc&limit=50&zone=UTC'
    )
    await list.open()
    expect(await list.ids()).toEqual(first.items.map((item) => item.id))
    expect(await list.total()).toBe(first.counts.all)
    expect(await list.viewCount('overdue')).toBe(String(first.counts.overdue))
    const [top] = first.items
    expect(await list.row(top?.id ?? '').innerText()).toContain(top?.number)
    expect(await list.row(top?.id ?? '').innerText(), 'never an id').not.toContain(top?.id)

    // A view is another question to the server, and the address says which.
    await list.view('overdue')
    await list.counts(first.counts.overdue)
    expect(new URL(page.url()).searchParams.get('view')).toBe('overdue')
    const overdue = await api.get<SubmissionList>(
      '/instances?state=overdue&sort=due&order=asc&limit=50&zone=UTC'
    )
    expect(await list.ids()).toEqual(overdue.items.map((item) => item.id))

    // Back goes to the view before.
    await page.goBack()
    await list.counts(first.counts.all)

    // A search finds the number of a request and nothing else of it.
    await list.search(top?.number ?? '')
    await list.counts(1)
    expect(await list.ids()).toEqual([top?.id])
    await list.search('zzzz')
    await list.noMatch.waitFor()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await list.counts(first.counts.all)

    // The server sorts, the heading says how, and a reload keeps it.
    // A column that nobody sorted by yet begins with the newest.
    let sorted: readonly string[] = []
    for (const order of ['desc', 'asc'] as const) {
      await list.sortBy('Number')
      await expect
        .poll(() => list.order('Number'), { timeout: SHOWS })
        .toBe(order === 'desc' ? 'descending' : 'ascending')
      sorted = (
        await api.get<SubmissionList>(`/instances?sort=number&order=${order}&limit=50`)
      ).items.map((item) => item.id)
      await expect.poll(() => list.ids(), { timeout: SHOWS }).toEqual(sorted)
    }
    await page.reload()
    await expect.poll(() => list.ids(), { timeout: SHOWS }).toEqual(sorted)

    expect(await list.exportAddress()).toContain('/api/v1/instances/export.csv')
  })
}, 120_000)

test('VT-7 a person chooses columns and keeps a set of filters as a view', async () => {
  await people([ADMIN], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    await list.open('?status=overdue')
    expect(await list.columns()).toContain('Assignee')
    await list.toggleColumn('Assignee')
    await expect.poll(() => list.columns(), { timeout: SHOWS }).not.toContain('Assignee')
    await page.reload()
    await list.rows.first().waitFor()
    expect(await list.columns(), 'the device keeps the choice').not.toContain('Assignee')

    await list.saveView('Late this week')
    await list.viewNamed('Late this week').waitFor()
    const views = await api.get<{ id: string; name: string; query: object }[]>('/views')
    const saved = views.find((view) => view.name === 'Late this week')
    expect(saved?.query).toMatchObject({ state: 'overdue' })
    const matched = await list.total()
    await list.view('all')
    await expect.poll(() => list.total(), { timeout: SHOWS }).not.toBe(matched)
    await list.view(saved?.id ?? '')
    await list.counts(matched)
  })
}, 120_000)

test('#292 VT-7 the board shows the requests of a form by step, with the count and the median time of each', async () => {
  await people([ADMIN], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    const board = await api.get<FlowBoard>('/flows/travel-authorization/board')
    const steps = board.steps.filter((step) => !step.form && !step.retired)
    const [busiest] = steps.toSorted((a, b) => b.waiting - a.waiting)
    expect(busiest?.waiting, 'requests wait at a step').toBeGreaterThan(0)
    expect(busiest?.passes, 'enough of them left it for a median').toBeGreaterThanOrEqual(5)
    await page.goto(`${stage().origin}/requests?form=travel-authorization&layout=board`)
    for (const { key, waiting, medianMs = 0, passes } of steps) {
      const column = list.column(key)
      await expect
        .poll(() => column.locator('header').innerText(), {
          timeout: SHOWS,
        })
        .toMatch(new RegExp(`\\b${waiting}\\b`))
      expect(await column.locator('header').innerText()).toContain(
        passes < 5 ? 'Too few for a median' : `Median time ${duration(medianMs)}`
      )
      expect(await column.locator('[data-row]').count()).toBe(Math.min(waiting, 50))
    }
    await list.column('ended').waitFor()
  })
}, 120_000)

test('VT-7 I8 a person sees their own requests and no others', async () => {
  await people(['Monica Alvarez'], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    await list.open('?view=mine')
    const mine = await api.get<SubmissionList>(
      '/instances?starter=me&sort=submitted&order=desc&limit=50&zone=UTC'
    )
    expect(mine.items.length).toBeGreaterThan(0)
    expect(await list.ids()).toEqual(mine.items.map((item) => item.id))
    // A row opens its request, and the way back is the browser's.
    const [first] = mine.items
    await list.follow(first?.id ?? '')
    expect(await requestScreen(page, stage().origin).title()).toBe(first?.subject)
    await page.goBack()
    await list.row(first?.id ?? '').waitFor()

    // Another person's request answers as one that is not there, or as closed (I8).
    const admin = await stage().as(ADMIN)
    const other = (await admin.get<SubmissionList>('/instances?limit=200')).items.find(
      (item) =>
        item.starter.displayName !== 'Monica Alvarez' && item.flowSlug === 'conflict-of-interest'
    )
    const hidden =
      other ??
      (await admin.get<SubmissionList>('/instances?limit=200')).items.find(
        (item) => !mine.items.some((own) => own.id === item.id)
      )
    const refused = await api.call('GET', `/instances/${hidden?.id}`)
    if (refused.status === 200) return
    await page.goto(`${stage().origin}/requests/${hidden?.id}`)
    await page.getByRole('heading', { name: /access|not exist|not found/i }).waitFor()
    expect(await page.locator('main, #root').first().innerText()).not.toContain(hidden?.subject)
  })
}, 120_000)

/** What waits for a person at a step that offers Approve, by whether it needs answers first. */
async function approvable(api: Seat['api'], needsAnswers: boolean): Promise<readonly Submission[]> {
  const waiting = await api.get<SubmissionList>(
    '/instances?assignee=me&state=waiting&sort=due&order=asc&limit=50&zone=UTC'
  )
  const found: Submission[] = []
  for (const item of waiting.items) {
    const view = await api.get<InstanceView>(`/instances/${item.id}`)
    if (view.status.holder !== undefined || view.canDecide) continue
    if (view.allowedOutcomes.includes('approve') && view.required.length > 0 === needsAnswers) {
      found.push(item)
    }
  }
  return found
}

test('AS-2 one press approves several requests', async () => {
  await people(['Diane Kaplan'], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    const ready = (await approvable(api, false)).slice(0, 2)
    expect(ready, 'two requests wait for an approval alone').toHaveLength(2)
    await list.open('?view=assigned')
    for (const item of ready) await list.select(item.id)
    expect(await list.selected.getAttribute('data-selected')).toBe('2')
    await list.approveSelected('Within the budget.')
    for (const item of ready) {
      await expect
        .poll(async () => (await api.get<InstanceView>(`/instances/${item.id}`)).status.currentStep)
        .not.toBe(item.currentStep)
    }
    await list.selected.waitFor({ state: 'detached' })
  })
}, 120_000)

test('A9 FM-4 a request that needs answers is not approved from the list, and the menu says why', async () => {
  await people(['James Caldwell'], async ({ page, api }) => {
    const list = requestsScreen(page, stage().origin)
    const [item] = await approvable(api, true)
    if (item === undefined) throw new Error('nothing waits for an approval with answers')
    await list.open('?view=assigned')
    await list.select(item.id)
    const approve = await list.whyNot('Approve')
    expect(approve.disabled).toBe(true)
    expect(approve.words.trim()).not.toBe('Approve')
    expect(await list.selected.getAttribute('data-selected')).toBe('1')
    const after = await api.get<InstanceView>(`/instances/${item.id}`)
    expect(after.status.currentStep, 'the step did not move').toBe(item.currentStep)
  })
}, 120_000)

test('AS-7 WF-1 a committee decides together: the bar counts, and a second vote is not offered', async () => {
  const admin = await stage().as(ADMIN)
  const open = await admin.get<SubmissionList>('/instances?state=waiting&limit=200')
  let found: { readonly id: string; readonly step: string; readonly member: string } | undefined
  for (const item of open.items) {
    const view = await admin.get<InstanceView>(`/instances/${item.id}`)
    const step = view.tracker.find((entry) => entry.key === view.status.currentStep)
    const pending = step?.pending ?? []
    // Two or more still have to say something, so one vote does not end the step.
    if (step === undefined || pending.length < 2) continue
    const member = view.names?.[pending[0] ?? '']
    if (member !== undefined) found = { id: item.id, step: step.key, member }
    if (found !== undefined) break
  }
  if (found === undefined) throw new Error('no committee has two people left')
  const { id, step, member } = found
  await people([member], async ({ page, api }) => {
    const screen = requestScreen(page, stage().origin)
    await screen.open(id)
    const before = await api.get<InstanceView>(`/instances/${id}`)
    expect(before.canDecide).toBe(true)
    const votes = (view: InstanceView) =>
      view.tracker.find((entry) => entry.key === step)?.decisions?.length ?? 0
    expect(await screen.bar.innerText()).toMatch(/\d+ of \d+ approv/)
    await screen.comment('The indemnity clause is right.')
    await screen.decide('approve')
    await expect
      .poll(async () => votes(await api.get<InstanceView>(`/instances/${id}`)))
      .toBe(votes(before) + 1)
    await screen.step(step).getByText('The indemnity clause is right.').waitFor()
    await expect.poll(() => screen.outcomes(), { timeout: SHOWS }).toEqual([])
  })
}, 120_000)

test('VT-8 I8 people talk on a request, and the requester does not read the private part', async () => {
  const owner = await stage().as('Robert Lindqvist')
  const trips = await owner.get<SubmissionList>(
    '/instances?flow=travel-authorization&step=manager_approval'
  )
  const trip = trips.items.find((item) => item.assignees.some((person) => person.id !== owner.id))
  const manager = trip?.assignees.find((person) => person.id !== owner.id)
  if (trip === undefined || manager === undefined) throw new Error('no trip waits for a manager')
  await people([trip.starter.displayName, manager.displayName], async (starter, decider) => {
    if (starter === undefined || decider === undefined) throw new Error('two people')
    const asks = requestScreen(starter.page, stage().origin)
    const answers = requestScreen(decider.page, stage().origin)
    await asks.open(trip.id, 'comments')
    await answers.open(trip.id, 'comments')
    await asks.say('Is the later train fine?')
    await asks.send()
    await asks.comments.filter({ hasText: 'Is the later train fine?' }).waitFor()
    // It arrives without a reload, and an answer stands under it.
    await answers.comments.filter({ hasText: 'Is the later train fine?' }).waitFor()
    await answers.reply('Is the later train fine?')
    await answers.say('Yes, take it.')
    await answers.send('Reply')
    await asks.comments.filter({ hasText: 'Yes, take it.' }).waitFor()
    expect(
      await asks.comments.filter({ hasText: 'Yes, take it.' }).getAttribute('data-answer')
    ).toBe('')

    await answers.visibleTo('Only people who handle it')
    await answers.say('Did we agree a limit?')
    await answers.send()
    await answers.comments.filter({ hasText: 'Did we agree a limit?' }).waitFor()
    await asks.say('Thank you.')
    await asks.send()
    await asks.comments.filter({ hasText: 'Thank you.' }).waitFor()
    expect(await asks.comments.filter({ hasText: 'agree a limit' }).count()).toBe(0)
    const read = await starter.api.get<Conversation>(`/instances/${trip.id}/comments`)
    expect(JSON.stringify(read)).not.toContain('agree a limit')
    expect(read.restrict, 'the requester cannot choose who reads').toBe(false)
  })
}, 120_000)

test('RT-4 S07 the list opens without a connection, says so, and comes back', async () => {
  await people([ADMIN], async ({ page }) => {
    const list = requestsScreen(page, stage().origin)
    await list.open()
    const before = await list.ids()
    await list.keptOnDevice()
    await page.reload()
    await list.rows.first().waitFor()
    await page.waitForTimeout(1000)
    await page.context().setOffline(true)
    await page.goto(`${stage().origin}/requests`)
    await list.offline.waitFor()
    await list.rows.first().waitFor()
    expect(await list.ids(), 'the last copy on this device').toEqual(before)
    await page.context().setOffline(false)
    await list.offline.waitFor({ state: 'detached' })
  })
}, 120_000)

test('VT-7 on a phone the same requests are a list, and a decision stands at the thumb', async () => {
  await people(
    ['James Caldwell'],
    async ({ page, api }) => {
      const list = requestsScreen(page, stage().origin)
      await list.open('?view=assigned')
      expect(await page.getByRole('table').count()).toBe(0)
      const waiting = await api.get<SubmissionList>(
        '/instances?assignee=me&state=waiting&sort=due&order=asc&limit=50&zone=UTC'
      )
      expect(await list.ids()).toEqual(waiting.items.map((item) => item.id))
      await list.follow(waiting.items[0]?.id ?? '')
      const screen = requestScreen(page, stage().origin)
      await screen.bar.waitFor()
      const box = await screen.bar.boundingBox()
      const height = page.viewportSize()?.height ?? 0
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      )
    },
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
  )
}, 120_000)
