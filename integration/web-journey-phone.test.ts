import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { inboxScreen } from '../tools/ui/inbox.js'
import { SHOWS } from '../tools/ui/parts.js'
import { type Campus, chairs, filePurchase, openCampus, PHONE } from './journey.js'

// S07, S09, RT-4, I2, I15, ADR 0025: an approver on a phone, on a connection
// that comes and goes. No word is lost and no decision stands twice.

let campus: Campus | undefined
let failed: unknown

beforeAll(async () => {
  campus = await openCampus('journey_phone').catch((error: unknown) => {
    failed = error
    return undefined
  })
}, 240_000)

afterAll(() => campus?.stop())

/** The server hears the next decision, and its answer never arrives: the train entered a tunnel. */
async function loseTheAnswer(page: Page): Promise<() => Promise<void>> {
  const context = page.context()
  let lost = false
  await context.route('**/api/v1/operations', async (route) => {
    if (lost || !(route.request().postData() ?? '').includes('step.completed@1')) {
      return route.continue()
    }
    lost = true
    await route.fetch()
    await context.setOffline(true)
    await route.abort('internetdisconnected')
  })
  return () => context.setOffline(false)
}

test('S07 S09 I2 two approvals on a phone survive a connection that drops', async () => {
  if (campus === undefined) throw failed ?? new Error('integration: the campus did not open')
  await campus.journey('E', async (journey) => {
    const { origin, enter, act } = journey
    const monica = await enter('Monica Alvarez')
    const [first, second] = [
      chairs('Stools for the soils laboratory', 'Laboratory stool, adjustable'),
      chairs('Lamps for the reading room', 'Reading lamp, brass'),
    ]
    await filePurchase(journey, monica, first)
    const number = await filePurchase(journey, monica, second)

    const diane = await enter('Diane Kaplan', PHONE)
    const { page } = diane
    const inbox = inboxScreen(page, origin)
    const { request } = inbox

    /* ---- The first, with a comment, and no connection for a while ---- */

    await act(
      diane,
      'opens the first',
      () => inbox.about(first.title).tap(),
      () => request.outcome('approve').waitFor()
    )
    await request.comment('Order the ones with a back rest.')
    const box = request.bar.locator('[data-outcome-comment]')
    await act(
      diane,
      'loses the connection and is told',
      () => page.context().setOffline(true),
      () =>
        page
          .getByText(/^You are offline/)
          .first()
          .waitFor()
    )
    expect(await request.outcome('approve').isDisabled(), 'nothing to press without a server').toBe(
      true
    )
    expect(await box.inputValue()).toBe('Order the ones with a back rest.')
    await act(
      diane,
      'has the connection again',
      () => page.context().setOffline(false),
      () => page.locator('[data-outcome="approve"]:enabled').waitFor()
    )
    expect(await box.inputValue()).toBe('Order the ones with a back rest.')
    await act(
      diane,
      'approves with the comment',
      () => request.outcome('approve').tap(),
      () => inbox.result.getByText(/^Approved /).waitFor()
    )

    /* ---- The second, and the connection drops while the answer is on its way ---- */

    await page.getByRole('button', { name: 'Inbox', exact: true }).tap()
    await inbox.about(second.title).tap()
    await request.outcome('approve').waitFor()
    const again = await loseTheAnswer(page)
    await act(
      diane,
      'approves as the connection drops',
      () => request.outcome('approve').tap(),
      () =>
        page
          .getByText(/^You are offline/)
          .first()
          .waitFor()
    )
    await act(
      diane,
      'learns that it stands',
      () => again(),
      () =>
        inbox.result
          .getByText(new RegExp(`^Approved .*${second.title}`))
          .waitFor({ timeout: SHOWS })
    )
    expect(await page.getByText(/cannot be reached/).count(), 'nothing false is left').toBe(0)

    /* ---- Both are decided once ---- */

    for (const what of [first, second]) {
      await monica.page.goto(`${origin}/requests`)
      await monica.page.getByRole('link', { name: what.title }).first().click()
      const own = inboxScreen(monica.page, origin).request
      await own.stepIs('department_approval', 'completed')
      await own.show('activity')
      await own.event('step.completed@1').first().waitFor()
      const said = await own.event('step.completed@1').allInnerTexts()
      expect(said.filter((line) => line.includes('Diane Kaplan'))).toHaveLength(1)
    }
    // Her words are with the decision, for the people who decide at the step (ADR 0021).
    await page.getByRole('button', { name: 'Inbox', exact: true }).tap()
    await page.getByRole('link', { name: 'Requests' }).first().tap()
    await page.getByRole('link', { name: first.title }).first().tap()
    await request.show('activity')
    await request.event('step.completed@1').getByText('back rest').waitFor()
  })
}, 240_000)
