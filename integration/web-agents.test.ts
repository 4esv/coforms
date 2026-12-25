import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FlowSummary, InstanceView, TimelineEntry } from '../interface/client/client.js'
import { agentsScreen, preparedCard } from '../tools/ui/agents.js'
import { requestScreen } from '../tools/ui/request.js'
import { evidence, openStory, type Seat, type Story } from './stage.js'

// S19, ADR 0035, AG-1, AG-2, AG-4, AG-5, A4, I16: the interface path. Lee adds
// an agent and gets its key once. The agent prepares a decision through the
// API, and Lee reads it over the decision, uses it, changes it or sets it
// aside. The history says who prepared and who decided.

let story: Story | undefined
let failed: unknown

beforeAll(async () => {
  try {
    story = await openStory('web_agents')
  } catch (error) {
    failed = error
  }
}, 180_000)

afterAll(() => story?.stop())

/** Lee at a browser. The page must not break. */
async function lee(body: (seat: Seat, house: Story) => Promise<void>): Promise<void> {
  if (story === undefined) throw failed ?? new Error('integration: the story did not start')
  const seat = await story.seat(story.cast.lee.id)
  try {
    await body(seat, story)
    expect(seat.faults).toEqual([])
  } catch (error) {
    await evidence([seat])
    throw error
  } finally {
    await seat.close()
  }
}

/** What the program with the key does: it reads the request and prepares a decision. */
async function prepare(origin: string, key: string, instanceId: string, comment: string) {
  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const { version } = (await (await call('GET', `/instances/${instanceId}`)).json()) as InstanceView
  const answer = await call('POST', '/operations', {
    id: randomUUID(),
    type: 'task.prepared@1',
    at: Date.now(),
    payload: {
      instanceId,
      version,
      outcome: 'approve',
      comment,
      because: [{ text: 'Two credits are within the limit' }],
    },
  })
  expect(answer.status, await answer.clone().text()).toBe(201)
}

const NAME = 'Desk helper'

test('S19 AG-1 AG-4 Lee adds an agent, uses what it prepared, and decides', async () => {
  await lee(async ({ page, api }, { origin, request, slug }) => {
    const agents = agentsScreen(page, origin)
    const forms = await api.get<FlowSummary[]>('/flows')
    await agents.open()
    const key = await agents.add(NAME, forms.find((form) => form.slug === slug)?.title ?? slug)
    expect(key).toMatch(/^cfa_/)
    expect(await page.content()).not.toContain(key)

    const id = await request('registrar')
    await prepare(origin, key, id, 'Within the limit of the program')
    const screen = requestScreen(page, origin)
    await screen.open(id)
    const card = preparedCard(page)
    const words = await card.shows()
    expect(words).toContain(`Prepared by ${NAME}, for you`)
    expect(words).toContain('Within the limit of the program')
    expect(words).toContain('Two credits are within the limit')
    // It is a proposal: the request still waits, and only the bar decides (I16).
    expect((await api.get<InstanceView>(`/instances/${id}`)).status.state).not.toBe('done')
    expect(await card.card.locator('[data-outcome]').count()).toBe(0)

    await card.use()
    await screen.decide('approve')
    await screen.becomes('completed')
    const history = await api.get<TimelineEntry[]>(`/instances/${id}/timeline`)
    expect(history.findLast(({ type }) => type === 'step.completed@1')).toMatchObject({
      comment: 'Within the limit of the program',
      prepared: { changed: false, agent: { name: NAME } },
    })
    await screen.show('activity')
    expect(await page.locator('[data-timeline]').innerText()).toContain(`Prepared by ${NAME}`)
  })
})

test('S19 AG-4 AG-5 Lee sets one aside, reads what the agent did, and ends it', async () => {
  await lee(async ({ page, api }, { origin, request, slug }) => {
    const made = (await api.call<{ key: string }>('POST', '/me/agents', {
      name: 'Second helper',
      may: ['prepare'],
      flows: [slug],
      expiresAt: Date.now() + 86_400_000,
    })) as { readonly body: { readonly key: string } }
    const id = await request('registrar')
    await prepare(origin, made.body.key, id, 'Fine')
    await requestScreen(page, origin).open(id)
    const card = preparedCard(page)
    await card.shows()
    await card.setAside()
    expect((await api.get<InstanceView>(`/instances/${id}`)).prepared).toBeUndefined()

    const agents = agentsScreen(page, origin)
    await agents.open()
    expect(await agents.activity('Second helper')).toContain('Prepared a decision')
    await page.keyboard.press('Escape')
    await agents.end('Second helper')
    await agents.row('Second helper').getByText('Ended').waitFor()
    const after = await fetch(`${origin}/api/v1/session`, {
      headers: { authorization: `Bearer ${made.body.key}` },
    })
    expect(after.status).toBe(401)
  })
})
