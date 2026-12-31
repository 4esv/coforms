import { afterAll, beforeAll, expect, test } from 'vitest'
import type { SubmissionList } from '../interface/client/client.js'
import { SHOWS } from '../tools/ui/parts.js'
import { faultsOfWidth } from '../tools/ui/wcag.js'
import { connected, evidence, openUniversity, type Seat, type Stage } from './stage.js'

// #290, ADR 0025, RT-1, A4, WCAG 2.1.1: the frame around every
// screen. A person goes from place to place with the keyboard and the page
// stays the same document with the same channel to the server, and every place
// fits a phone that is 360 px wide.

let house: Stage | undefined
let failed: unknown

beforeAll(async () => {
  try {
    house = await openUniversity('web_shell')
  } catch (error) {
    failed = error
  }
}, 240_000)

afterAll(() => house?.stop())

/** The administrator, who may open every place. */
async function sit(
  options: Parameters<Stage['seat']>[1],
  body: (seat: Seat, origin: string) => Promise<void>
): Promise<void> {
  if (house === undefined) throw failed ?? new Error('integration: the university did not open')
  const seat = await house.seat('Eric Halvorsen', { reducedMotion: 'reduce', ...options })
  try {
    await body(seat, house.origin)
    expect(seat.faults, 'the page broke').toEqual([])
  } catch (error) {
    await evidence([seat])
    throw error
  } finally {
    await seat.close()
  }
}

/** Each place of the navigation; its page has the same name. */
const PLACES = {
  Inbox: '/inbox',
  Requests: '/requests',
  Drafts: '/drafts',
  Forms: '/forms',
  Reports: '/reports',
  People: '/people',
  'Groups and teams': '/groups',
  'Roles and access': '/access',
  Connections: '/connections',
  Agents: '/agents',
  Email: '/email',
  'Audit log': '/audit',
} as const

test('#290 RT-1 the keyboard goes through every place in one document, on one channel', async () => {
  await sit({}, async ({ page }, origin) => {
    let documents = 0
    page.on('domcontentloaded', () => {
      documents += 1
    })
    const channels: { closed: boolean }[] = []
    page.on('websocket', (socket) => {
      const channel = { closed: false }
      channels.push(channel)
      socket.on('close', () => {
        channel.closed = true
      })
    })
    // Drafts follow no request, so the first channel is that of the frame.
    await page.goto(`${origin}/drafts`)
    await page.getByRole('heading', { level: 1, name: 'Drafts' }).waitFor({ timeout: SHOWS })
    expect(await connected(page)).toBe('live')
    const [channel] = channels
    expect(documents).toBe(1)

    for (const [name, path] of Object.entries(PLACES)) {
      const link = page
        .getByRole('navigation')
        .getByRole('link', { name: new RegExp(`^${name}`) })
        .first()
      await link.focus()
      await page.keyboard.press('Enter')
      await page.waitForURL((url) => url.pathname === path)
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor({ timeout: SHOWS })
    }
    // The browser's own way back is a move like any other.
    await page.goBack()
    await page.getByRole('heading', { level: 1, name: 'Email' }).waitFor({ timeout: SHOWS })

    expect(documents, 'no move loads a document').toBe(1)
    expect(channel?.closed, 'the channel of the frame is still open').toBe(false)
  })
}, 120_000)

test('#290 A4 every place, a request and the builder fit 360 px', async () => {
  const phone = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }
  await sit(phone, async ({ page, api }, origin) => {
    const waiting = await api.get<SubmissionList>('/instances?state=waiting&limit=1')
    const form = 'travel-authorization'
    const found: Record<string, readonly string[]> = {}
    for (const path of [
      ...Object.values(PLACES),
      `/requests/${waiting.items[0]?.id}`,
      `/requests?form=${form}&layout=board`,
      '/requests/new',
      `/requests/new/${form}`,
      ...['fields', 'workflow', 'permissions', 'settings'].map(
        (tab) => `/forms/${form}/edit/${tab}`
      ),
    ]) {
      await page.goto(origin + path)
      await page.locator('h1').first().waitFor({ timeout: SHOWS })
      await page.waitForFunction(
        () => document.querySelector('[aria-busy="true"]') === null,
        undefined,
        { timeout: SHOWS }
      )
      const faults = await faultsOfWidth(page)
      if (faults.length > 0) found[path] = faults
    }
    expect(found).toEqual({})
  })
}, 180_000)
