import { randomUUID } from 'node:crypto'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { inboxScreen } from '../tools/ui/inbox.js'
import { go, SHOWS, words } from '../tools/ui/parts.js'
import { peopleScreen } from '../tools/ui/people.js'
import { requestScreen } from '../tools/ui/request.js'
import { signInScreen } from '../tools/ui/sign-in.js'
import { type Campus, chairs, filePurchase, openCampus } from './journey.js'

// S17, AS-7, A4, ID-5, WF-5, ADR 0025: a committee that decides at the same
// moment, and a manager who leaves with open work.

let campus: Campus | undefined
let failed: unknown

beforeAll(async () => {
  campus = await openCampus('journey_people').catch((error: unknown) => {
    failed = error
    return undefined
  })
}, 240_000)

afterAll(() => campus?.stop())

const open = (): Campus => {
  if (campus === undefined) throw failed ?? new Error('integration: the campus did not open')
  return campus
}

/** Three of the four of the committee must agree, and one of them has. */
const DISCLOSURE = /Conflict disclosure.*Committee/
/** Who of them has voted depends on the day, because the history of the demo ends today. */
const COMMITTEE = ['Helen Marchetti', 'William Achterberg', 'Vivian Osborne', 'Joel Abernathy']

async function waitsFor(page: Page, origin: string): Promise<boolean> {
  const answer = await page.request.get(`${origin}/api/v1/inbox`)
  expect(answer.ok(), await answer.text()).toBe(true)
  const tasks = (await answer.json()) as { flowSlug: string; step: string }[]
  return tasks.some(
    (one) => one.flowSlug === 'conflict-disclosure' && one.step === 'committee_decision'
  )
}

test('S17 AS-7 A4 a committee decides at the same moment, and the late vote is told so', async () => {
  await open().journey('C', async ({ origin, enter, act }) => {
    const committee = await Promise.all(COMMITTEE.map((name) => enter(name)))
    const waiting = await Promise.all(committee.map(({ page }) => waitsFor(page, origin)))
    const members = committee.filter((_, index) => waiting[index])
    expect(members, 'one of the four has voted').toHaveLength(3)
    const seats = members.map((member) => ({
      member,
      inbox: inboxScreen(member.page, origin),
      at: requestScreen(member.page, origin),
    }))
    for (const { member, inbox, at } of seats) {
      await inbox.about(DISCLOSURE).click()
      await act(
        member,
        'has the disclosure open',
        () => at.bar.waitFor(),
        () => at.bar.getByText('1 of 3 approved').waitFor()
      )
    }
    // Everybody has written, and nobody knows what the others do.
    for (const { member, at } of seats) await at.comment(`Agreed. ${member.name.split(' ')[0]}`)
    const settled = (seat: (typeof seats)[number]) =>
      seat.inbox.result
        .getByText(/^Approved /)
        .or(seat.at.leftover)
        .or(seat.at.refusal)
        .first()
    await Promise.all(
      seats.map((seat) =>
        act(
          seat.member,
          'approves with the others',
          () => seat.at.decide('approve'),
          () => settled(seat).waitFor({ timeout: SHOWS })
        )
      )
    )
    const counted = await Promise.all(
      seats.map((seat) => seat.inbox.result.getByText(/^Approved /).isVisible())
    )
    expect(counted.filter(Boolean), 'two more votes finish the step').toHaveLength(2)
    const late = seats[counted.indexOf(false)]
    if (late === undefined) throw new Error('nobody was late')
    // The late one reads why, and the words are not lost.
    await act(
      late.member,
      'is told that the step is decided',
      async () => undefined,
      () => late.at.overtaken.waitFor()
    )
    const others = seats.filter((seat) => seat !== late).map((seat) => seat.member.name)
    const told = await words(late.at.overtaken)
    for (const name of others) expect(told, 'who was faster').toContain(name)
    expect(told).toContain('approved this')
    expect(told, 'whether the late vote counts').toContain('does not count')
    expect(await late.at.outcomes(), 'nothing is left to press').toEqual([])
    expect(await words(late.at.leftover)).toContain('Agreed.')
  })
}, 180_000)

/** The first administrator may reassign everywhere; one who came later gives rights away and has not this one. */
async function loseReassign(page: Page, origin: string): Promise<void> {
  const session = await page.request.get(`${origin}/api/v1/session`)
  const { principal, csrfToken } = (await session.json()) as {
    principal: { id: string }
    csrfToken: string
  }
  const answer = await page.request.post(`${origin}/api/v1/operations`, {
    headers: { origin, 'x-csrf-token': csrfToken },
    data: {
      id: randomUUID(),
      type: 'config.grant.changed@1',
      at: Date.now(),
      actor: principal.id,
      payload: {
        principal: principal.id,
        resource: '*',
        scopes: ['task.reassign'],
        change: 'revoked',
      },
    },
  })
  expect(answer.ok(), await answer.text()).toBe(true)
  await page.reload()
}

test('ID-5 WF-5 a manager leaves, and the work goes to the next one', async () => {
  await open().journey('F', async (journey) => {
    const { origin, enter, act } = journey
    const what = chairs('Safety glasses for the concrete laboratory', 'Safety glasses, box of 12')
    const monica = await enter('Monica Alvarez')
    await filePurchase(journey, monica, what)
    const diane = await enter('Diane Kaplan')
    await inboxScreen(diane.page, origin).about(what.title).click()

    const eric = await enter('Eric Halvorsen')
    await loseReassign(eric.page, origin)
    const people = peopleScreen(eric.page, origin)
    await go(eric.page, 'People')
    await act(
      eric,
      'opens the person',
      () => people.follow('Diane Kaplan'),
      () => people.work.first().waitFor()
    )
    const leaves = await people.openDeactivation()
    expect(await words(leaves.follows)).toMatch(/will have no assignee/)
    await leaves.giveTo('William Achterberg')
    // He may give rights away and has not this one: the dialog gives it to him, and says so.
    await eric.page.locator('[data-gives-access]').waitFor()
    await act(
      eric,
      'deactivates and reassigns',
      () => leaves.send(),
      () => people.deactivated.getByText(/reassigned to William Achterberg/).waitFor()
    )

    // Her page is open, and says so without a press.
    await act(
      diane,
      'is signed out',
      async () => undefined,
      () => signInScreen(diane.page, origin).ended.waitFor()
    )

    const william = await enter('William Achterberg')
    const inbox = inboxScreen(william.page, origin)
    await inbox.about(what.title).click()
    await act(
      william,
      'approves what he inherited',
      () => inbox.request.decide('approve'),
      () => inbox.result.getByText(/^Approved /).waitFor()
    )
    // The person who asked reads who decided.
    const own = requestScreen(monica.page, origin)
    await own.stepIs('department_approval', 'completed')
    // The name comes with the history, a moment after the state of the step.
    await own.step('department_approval').getByText('William Achterberg').first().waitFor()
  })
}, 180_000)
