import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FlowPerformance, Report, SubmissionList } from '../interface/client/client.js'
import { evidence, openUniversity, type Seat, type Stage } from './stage.js'

// VT-9, VT-1, A9, ADR 0025: one truth in the reports. The sentence at the top,
// the chart and the table say one figure for a step, and every number opens
// exactly the requests that it counts: the page reads the number, follows the
// link and compares it with the total of the list and with the API.

let house: Stage | undefined
let failed: unknown

beforeAll(async () => {
  try {
    house = await openUniversity('web_reports')
  } catch (error) {
    failed = error
  }
}, 240_000)

afterAll(() => house?.stop())

const FORMS = ['purchase-requisition', 'travel-authorization', 'system-access']

async function at(person: string, body: (seat: Seat, origin: string) => Promise<void>) {
  if (house === undefined) throw failed ?? new Error('integration: the university did not start')
  const seat = await house.seat(person)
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

/** How many requests the server lists for the filters of an address of the interface. */
async function listed({ api }: Seat, href: string): Promise<number> {
  const query = new URL(href, 'http://list').searchParams
  const names: Readonly<Record<string, string>> = { form: 'flow', status: 'state', step: 'step' }
  const asked = new URLSearchParams({ limit: '1' })
  for (const [name, value] of query) {
    const known = names[name]
    if (known === undefined) throw new Error(`the test does not know the filter ${name}`)
    asked.set(known, value)
  }
  return (await api.get<SubmissionList>(`/instances?${asked}`)).total
}

test('VT-9 VT-1 the overview, the list of requests and the inbox count the same', async () => {
  await at('Eric Halvorsen', async (seat, origin) => {
    const { page, api } = seat
    const report = await api.get<Report>('/reports/overview')
    await page.goto(`${origin}/reports`)
    await page.locator('[data-finding]').waitFor()
    expect(await page.locator('[data-finding]').innerText()).toContain(
      `${report.totals.overdue} of ${report.totals.open} open requests are overdue.`
    )
    await page.locator('[data-figure="overdue"] a').click()
    await page.locator(`[data-count="${report.totals.overdue}"]`).first().waitFor()
    expect(await listed(seat, '/requests?status=overdue')).toBe(report.totals.overdue)
    expect(await listed(seat, '/requests?status=waiting')).toBe(report.totals.open)
    const inbox = await api.get<{ counts: { assigned: number } }>('/inbox/requests?tab=assigned')
    const mine = await api.get<SubmissionList>('/instances?assignee=me&limit=1')
    expect(inbox.counts.assigned).toBe(mine.total)
  })
}, 120_000)

test('VT-9 A9 each number of a form opens exactly the requests that it counts', async () => {
  await at('Eric Halvorsen', async (seat, origin) => {
    const { page, api } = seat
    for (const slug of FORMS) {
      await page.goto(`${origin}/reports/${slug}`)
      await page.locator('[data-finding]').waitFor()
      const links = await page
        .locator('[data-opens][href^="/requests"]')
        .evaluateAll((all) =>
          all.map((one) => ({ href: one.getAttribute('href') ?? '', text: one.textContent ?? '' }))
        )
      expect(links.length, slug).toBeGreaterThan(2)
      for (const { href, text } of links) {
        expect([href, await listed(seat, href)]).toEqual([href, Number(text.replace(/\D/g, ''))])
      }
      // The lists of the page itself: submitted and finished in the period.
      for (const kind of ['submitted', 'finished']) {
        const number = page.locator(`[data-figure="${kind}"] a`)
        const said = Number((await number.innerText()).replace(/\D/g, ''))
        await number.click()
        await page.locator(`[data-behind="${said}"]`).waitFor()
        await page.goBack()
      }
      // One figure for the slowest step: the sentence, and the longest bar.
      const { steps } = await api.get<FlowPerformance>(`/flows/${slug}/performance`)
      const [longest] = steps
        .filter((step) => !step.form && step.time.medianMs !== undefined)
        .sort((a, b) => (b.time.medianMs ?? 0) - (a.time.medianMs ?? 0))
      const finding = await page.locator('[data-finding]').innerText()
      const figure = /a median of ([^.]+)\./.exec(finding)?.[1]
      expect(longest, slug).toBeDefined()
      expect(figure, finding).toBeDefined()
      const row = page.locator('section[aria-label="Steps"] tr', { hasText: figure ?? '' })
      expect(await row.count(), `${slug}: ${finding}`).toBeGreaterThan(0)
      expect(await page.locator('[data-chart="steps"]').innerText()).toContain(figure ?? '')
    }
  })
}, 240_000)
