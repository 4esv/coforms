import { afterAll, beforeAll, expect, test } from 'vitest'
import type { SubmissionList } from '../interface/client/client.js'
import { agentsScreen } from '../tools/ui/agents.js'
import { openMenu } from '../tools/ui/parts.js'
import { requestScreen } from '../tools/ui/request.js'
import { requestsScreen } from '../tools/ui/requests.js'
import { faultsOfAccess, faultsOfLayer, faultsOfNames, walk } from '../tools/ui/wcag.js'
import { evidence, openUniversity, type Seat, type Stage } from './stage.js'

// ADR 0025, WCAG 2.2 AA: every screen that has a page object can be heard and
// be used from the keyboard: names, roles, headings, the order of the focus, a
// way out of every layer, and the contrast of what the browser paints. A new
// screen adds one line to SCREENS.

let house: Stage | undefined
let failed: unknown
/** A request that James Caldwell can decide, and one that is closed. */
let open = ''
let closed = ''

beforeAll(async () => {
  try {
    house = await openUniversity('web_access')
    const james = await house.as('James Caldwell')
    const mine = await james.get<SubmissionList>('/instances?assignee=me&state=waiting&limit=1')
    const done = await james.get<SubmissionList>('/instances?state=done&limit=1')
    open = mine.items[0]?.id ?? ''
    closed = done.items[0]?.id ?? ''
  } catch (error) {
    failed = error
  }
}, 240_000)

afterAll(() => house?.stop())

const LOOKS = {
  light: { colorScheme: 'light' },
  dark: { colorScheme: 'dark' },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
} as const

async function at(look: keyof typeof LOOKS, body: (seat: Seat) => Promise<void>): Promise<void> {
  if (house === undefined) throw failed ?? new Error('integration: the university did not open')
  const seat = await house.seat('James Caldwell', { reducedMotion: 'reduce', ...LOOKS[look] })
  try {
    await body(seat)
  } catch (error) {
    await evidence([seat])
    throw error
  } finally {
    await seat.close()
  }
}

const SCREENS: Readonly<Record<string, (seat: Seat, origin: string) => Promise<void>>> = {
  'the list of requests': (seat, origin) => requestsScreen(seat.page, origin).open(),
  'a list without a match': (seat, origin) => requestsScreen(seat.page, origin).open('?q=zzzz'),
  'a request to decide': (seat, origin) => requestScreen(seat.page, origin).open(open),
  'its comments': (seat, origin) => requestScreen(seat.page, origin).open(open, 'comments'),
  'its activity': (seat, origin) => requestScreen(seat.page, origin).open(open, 'activity'),
  'the agents of a person': (seat, origin) => agentsScreen(seat.page, origin).open(),
  'a closed request': (seat, origin) => requestScreen(seat.page, origin).open(closed),
}

for (const look of ['light', 'dark', 'phone'] as const) {
  test(`WCAG AA names, roles, headings and contrast, ${look}`, async () => {
    const found: Record<string, readonly string[]> = {}
    await at(look, async (seat) => {
      for (const [name, show] of Object.entries(SCREENS)) {
        await show(seat, house?.origin ?? '')
        await seat.page.waitForLoadState('networkidle').catch(() => undefined)
        const faults = await faultsOfAccess(seat.page)
        if (faults.length > 0) found[name] = faults
      }
      expect(found).toEqual({})
    })
  }, 120_000)
}

test('WCAG 2.1.1 2.1.2 2.4.3 2.4.7 the keyboard reaches everything in order and gets out again', async () => {
  await at('light', async (seat) => {
    const found: Record<string, readonly string[]> = {}
    for (const [name, show] of Object.entries(SCREENS)) {
      await show(seat, house?.origin ?? '')
      const { stops, faults } = await walk(seat.page)
      expect(stops.length, name).toBeGreaterThan(5)
      if (faults.length > 0) found[name] = faults
    }
    expect(found).toEqual({})
  })
}, 180_000)

test('WCAG 2.1.2 a menu, a dialog and the search keep the focus and give it back', async () => {
  await at('light', async (seat) => {
    const { page } = seat
    const screen = requestScreen(page, house?.origin ?? '')
    const found: Record<string, readonly string[]> = {}
    const layer = async (name: string, show: () => Promise<unknown>) => {
      // Each starts from a fresh page, so one that does not close hides no other.
      await screen.open(open)
      const faults = await faultsOfLayer(page, async () => {
        await show()
        const inside = await faultsOfNames(page)
        if (inside.length > 0) found[`${name}, names`] = inside
      })
      if (faults.length > 0) found[name] = faults
    }
    await layer('the menu', () => openMenu(page, 'More actions'))
    await layer('the return', () => screen.openReturn())
    await layer('the search', () => page.locator('[data-search]').click())
    await layer('the shortcuts', async () => {
      await page.locator('[data-print-pdf]').focus()
      await page.keyboard.press('?')
      await page.getByRole('dialog').waitFor()
    })
    expect(found).toEqual({})
  })
}, 120_000)

test('SCREENS.md the list works from the keyboard: move, preview, choose, open', async () => {
  await at('light', async (seat) => {
    const { page } = seat
    const list = requestsScreen(page, house?.origin ?? '')
    await list.open()
    const [first, second] = await list.ids()
    const focused = () =>
      page.evaluate(
        () => document.activeElement?.closest('[data-row]')?.getAttribute('data-row') ?? ''
      )
    await page.keyboard.press('j')
    expect(await focused()).toBe(first)
    await page.keyboard.press('j')
    expect(await focused()).toBe(second)
    await page.keyboard.press('k')
    expect(await focused()).toBe(first)
    await page.keyboard.press('x')
    expect(await list.selected.getAttribute('data-selected')).toBe('1')
    await page.keyboard.press('x')
    await list.selected.waitFor({ state: 'detached' })
    await page.keyboard.press('Space')
    await list.preview.waitFor()
    await page.keyboard.press('Enter')
    await page.waitForURL(`**/requests/${first}`)
  })
}, 120_000)
