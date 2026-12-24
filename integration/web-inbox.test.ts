import { afterAll, beforeAll, expect, test } from 'vitest'
import type { InstanceView } from '../interface/client/client.js'
import { inboxScreen } from '../tools/ui/inbox.js'
import { evidence, must, openStory, type Seat, type Story } from './stage.js'

// VT-1, AS-2, S09, S11, S16, RT-1, ADR 0025: the inbox in Chromium against a
// real server: what waits for a person stands under the tab that says why, a
// decision takes it away and shows the next one, and Undo brings it back. The
// tabs of interface.test.ts and the due time of tracker.test.ts move here.

let story: Story | undefined
let failed: unknown

beforeAll(async () => {
  try {
    story = await openStory('web_inbox')
  } catch (error) {
    failed = error
  }
}, 180_000)

afterAll(() => story?.stop())

const stage = (): Story => {
  if (story === undefined) throw failed ?? new Error('integration: the story did not start')
  return story
}

async function at(role: keyof Story['cast'], body: (seat: Seat) => Promise<void>): Promise<void> {
  const seat = await stage().seat(stage().cast[role].id)
  try {
    await body(seat)
    expect(seat.faults, 'the page broke').toEqual([])
  } catch (error) {
    await evidence([seat])
    throw error
  } finally {
    await seat.close()
  }
}

test('VT-1 AS-2 S09 a task goes from Available to Assigned to me, and leaves with the decision', async () => {
  const { request, origin, cast } = stage()
  const id = await request('registrar')
  await at('ana', async ({ page, api }) => {
    const inbox = inboxScreen(page, origin)
    await inbox.open('?tab=available')
    await inbox.row(id).waitFor()
    await inbox.select(id)
    await inbox.request.claim()
    expect((await api.get<InstanceView>(`/instances/${id}`)).status.holder).toBe(cast.ana.id)
    await inbox.tab('assigned')
    await inbox.row(id).waitFor()
    // The step has a due time, so its row says when (SE-3).
    expect(await inbox.row(id).innerText()).toMatch(/today|tomorrow|overdue|\d/i)
    await inbox.select(id)
    await inbox.request.decide('approve')
    await inbox.row(id).waitFor({ state: 'detached' })
    expect((await api.get<InstanceView>(`/instances/${id}`)).status.state).toBe('done')
    await inbox.result.getByText(/^Approved /).waitFor()
  })
}, 120_000)

test('S16 WF-5 the inbox takes a decision back', async () => {
  const { request, origin, cast } = stage()
  const id = await request('advisor')
  await at('advisor', async ({ page, api }) => {
    const { version } = await api.get<InstanceView>(`/instances/${id}`)
    await must(api.act('step.claimed@1', { instanceId: id, expectedVersion: version }))
    const inbox = inboxScreen(page, origin)
    await inbox.open('?tab=assigned')
    await inbox.select(id)
    await inbox.request.decide('approve')
    await inbox.row(id).waitFor({ state: 'detached' })
    await inbox.undoLast()
    await inbox.row(id).waitFor()
    expect((await api.get<InstanceView>(`/instances/${id}`)).status).toMatchObject({
      currentStep: 'advisor',
      holder: cast.advisor.id,
    })
  })
}, 120_000)

test('RT-1 A4 a request that arrives while the inbox is open is announced and does not move the list', async () => {
  const { request, origin } = stage()
  await request('advisor')
  await at('advisor', async ({ page }) => {
    const inbox = inboxScreen(page, origin)
    await inbox.open('?tab=assigned')
    await inbox.pane.waitFor()
    const before = await inbox.ids()
    const id = await request('advisor')
    await inbox.fresh.waitFor()
    expect(await inbox.ids()).toEqual(before)
    await inbox.fresh.getByRole('button', { name: 'Show' }).click()
    await inbox.row(id).waitFor()
  })
}, 120_000)
