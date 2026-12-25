import { afterAll, beforeAll, expect, test } from 'vitest'
import { auditScreen, reportScreen } from '../tools/ui/audit.js'
import { inboxScreen } from '../tools/ui/inbox.js'
import { newRequestScreen } from '../tools/ui/new-request.js'
import { bell, go, SHOWS, tabTo, words } from '../tools/ui/parts.js'
import { requestScreen } from '../tools/ui/request.js'
import {
  arrived,
  type Campus,
  chairs,
  filePurchase,
  fillPurchase,
  numberSaid,
  openCampus,
  type Person,
  quotation,
  STEP,
} from './journey.js'

// S06, S09, S11, S14, S15, S18, S20, FM-8, VT-8, VT-9, ADR 0025: one purchase from
// the first question to the order, through the hands of eight people, and one
// that a department refuses.

let campus: Campus | undefined
let failed: unknown

beforeAll(async () => {
  campus = await openCampus('journey_purchase').catch((error: unknown) => {
    failed = error
    return undefined
  })
}, 240_000)

afterAll(() => campus?.stop())

const open = (): Campus => {
  if (campus === undefined) throw failed ?? new Error('integration: the campus did not open')
  return campus
}

const TITLE = 'Triaxial testing system for the geotechnical laboratory'
const LINES = [
  ['Triaxial load frame, 100 kN', 1, 64_500],
  ['Pressure and volume controller', 4, 7_850],
  ['Data acquisition module', 2, 6_275],
  ['Installation and training on site', 1, 9_400],
] as const

test('S06 S09 S11 S15 S20 FM-8 a purchase goes from the first question to the order', async () => {
  await open().journey('A', async (journey) => {
    const { origin, enter, act } = journey
    const diane = await enter('Diane Kaplan')
    const monica = await enter('Monica Alvarez')

    /* ---- Monica files it ---- */

    const form = newRequestScreen(monica.page, origin)
    await act(
      monica,
      'opens the form',
      () => form.begin('Purchase requisition'),
      () => form.next.waitFor()
    )
    await act(
      monica,
      'is told what is missing',
      () => form.next.click(),
      () => form.problems.waitFor()
    )
    await fillPurchase(form, { title: TITLE, lines: LINES, total: 121_400 })
    // Four lines make a total of their own beside the one that the person writes.
    expect(await words(form.rowsTotal)).toContain('117,850')
    // Above the limits finance and the vice president stand in the route.
    expect(await words(form.route)).toMatch(
      new RegExp(`${STEP.department}.*${STEP.procurement}.*${STEP.finance}.*${STEP.executive}`)
    )
    await form.missing().then((left) => expect(left, 'the quotation is required now').toBe(1))
    await act(
      monica,
      'attaches the quotation',
      () => form.attach('quotations', quotation('quotation-Q-2291.pdf')),
      () => form.saved()
    )
    await act(
      monica,
      'reviews',
      () => form.toReview(),
      () => monica.page.getByText('quotation-Q-2291.pdf').first().waitFor()
    )
    await act(monica, 'submits', () => form.next.click(), arrived(monica.page))
    const number = await numberSaid(monica.page)

    /* ---- Diane returns it with a comment on an answer ---- */

    const inbox = inboxScreen(diane.page, origin)
    await act(
      diane,
      'sees that it arrived',
      () => go(diane.page, 'Inbox'),
      async () => {
        await inbox.fresh.or(inbox.about(TITLE)).first().waitFor({ timeout: SHOWS })
        if (await inbox.fresh.isVisible()) await inbox.showNew()
        await inbox.about(TITLE).waitFor()
      }
    )
    const paper = requestScreen(diane.page, origin)
    await act(
      diane,
      'opens it',
      () => inbox.about(TITLE).click(),
      () =>
        diane.page.getByRole('heading', { level: 2, name: TITLE }).or(paper.bar).first().waitFor()
    )
    await act(
      diane,
      'comments on the total',
      async () => {
        await paper.askAbout('total')
        await paper.say('The quotation adds up to 117,850. What is the rest?')
        await paper.send()
      },
      () => paper.comments.filter({ hasText: 'What is the rest?' }).waitFor()
    )
    const back = await paper.openReturn()
    await back.write('Name the freight in the total, and correct the delivery location.')
    await act(
      diane,
      'returns it',
      () => back.send(),
      () => inbox.result.getByText(/^Returned for changes /).waitFor()
    )

    /* ---- Monica changes it and sends it again ---- */

    const notes = bell(monica.page)
    await act(
      monica,
      'hears of the return',
      () => notes.open(),
      () =>
        notes
          .about(number)
          .getByText(/returned/i)
          .first()
          .waitFor()
    )
    await monica.page.keyboard.press('Escape')
    const own = inboxScreen(monica.page, origin)
    await go(monica.page, 'Inbox')
    await own.tab('returned')
    await own.about(TITLE).click()
    await act(
      monica,
      'opens it for changes',
      () => own.request.toForm.click(),
      () => form.returned.waitFor()
    )
    expect(await words(form.about('total'))).toContain('What is the rest?')
    await form.writeNumber('total', 120_250)
    await form.write('delivery_location', 'Whitlock Hall, room 012, loading dock on the north side')
    await form.saved()
    await form.toReview()
    await act(monica, 'submits it again', () => form.next.click(), arrived(monica.page))

    /* ---- Diane reads what changed and approves with a condition ---- */

    await go(diane.page, 'Inbox')
    await inbox.fresh.or(inbox.about(TITLE)).first().waitFor({ timeout: SHOWS })
    if (await inbox.fresh.isVisible()) await inbox.showNew()
    await inbox.about(TITLE).click()
    await act(
      diane,
      'sees what changed',
      () => paper.showChanges(),
      () => paper.changes.nth(1).waitFor()
    )
    expect((await paper.changes.allInnerTexts()).join(' ')).toMatch(/\$121,400\.00\s+\$120,250\.00/)
    expect(await paper.changes.count(), 'two answers changed and no other').toBe(2)
    await paper.comment('Approved on the condition that the frame arrives before the term begins.')
    await act(
      diane,
      'approves with a condition',
      () => paper.decide('approve'),
      () => inbox.result.getByText(/^Approved /).waitFor()
    )
    await diane.close()

    /* ---- James claims it and approves with the keyboard ---- */

    const james = await enter('James Caldwell')
    const desk = inboxScreen(james.page, origin)
    const task = requestScreen(james.page, origin)
    await desk.tab('unclaimed')
    await desk.about(TITLE).focus()
    await james.page.keyboard.press('Enter')
    const claim = task.bar.locator('[data-claim]').first()
    await claim.waitFor()
    await tabTo(james.page, claim)
    await act(
      james,
      'claims it with the keyboard',
      () => james.page.keyboard.press('Enter'),
      () => task.outcome('approve').waitFor()
    )
    const code = task.answer('commodity_code').locator('button').first()
    await tabTo(james.page, code)
    await james.page.keyboard.press('Enter')
    await james.page.getByRole('option', { name: '1100 Laboratory equipment' }).waitFor()
    await james.page.keyboard.type('1100')
    await james.page.keyboard.press('Enter')
    await task.answer('commodity_code').getByText('1100 Laboratory equipment').first().waitFor()
    // The letter A belongs to the list while the focus is on it, so he goes on to the button.
    await tabTo(james.page, task.outcome('approve'))
    await act(
      james,
      'approves with the keyboard',
      () => james.page.keyboard.press('Enter'),
      () => desk.result.getByText(/^Approved /).waitFor()
    )

    /* ---- Finance signs, and the vice president after the offices ---- */

    const signs = async (
      name: string,
      field: string,
      also: (at: ReturnType<typeof requestScreen>) => Promise<unknown>,
      decide: (at: ReturnType<typeof requestScreen>) => Promise<unknown>
    ): Promise<Person> => {
      const person = await enter(name)
      const list = inboxScreen(person.page, origin)
      const at = requestScreen(person.page, origin)
      await list.tab('assigned')
      await list.about(TITLE).click()
      await at.outcome('approve').waitFor()
      await also(at)
      await at.sign(field, name)
      await act(
        person,
        'signs and approves',
        () => decide(at),
        () => list.result.getByText(/^Approved /).waitFor()
      )
      return person
    }
    const robert = await signs(
      'Robert Lindqvist',
      'finance_signature',
      (at) => at.confirm('budget_verified'),
      (at) =>
        at.refuse(
          'approve_with_conditions',
          'Charge the training to the operating budget of this year.',
          'Approve with conditions'
        )
    )
    await robert.close()

    /* ---- Two offices have it at the same time, and the last one sends it on ---- */

    const priya = await enter('Priya Natarajan')
    const gary = await enter('Gary Petersen')
    for (const person of [priya, gary]) {
      const list = inboxScreen(person.page, origin)
      await list.tab('assigned')
      await list.about(TITLE).click()
      await requestScreen(person.page, origin).outcome('approve').waitFor()
    }
    for (const person of [gary, priya]) {
      const list = inboxScreen(person.page, origin)
      await act(
        person,
        'approves for an office',
        () => requestScreen(person.page, origin).decide('approve'),
        () => list.result.getByText(/^Approved /).waitFor()
      )
      await person.close()
    }
    const catherine = await signs(
      'Catherine Brandt',
      'executive_signature',
      async () => undefined,
      (at) => at.decide('approve')
    )
    await catherine.close()

    /* ---- Procurement orders it ---- */

    await go(james.page, 'Inbox')
    await desk.tab('unclaimed')
    // It came back a moment ago. An open list does not move by itself: it says so, and James asks for it.
    await desk.about(TITLE).or(desk.fresh).first().waitFor({ timeout: SHOWS })
    if (await desk.fresh.isVisible()) await desk.showNew()
    await desk.about(TITLE).click()
    // Who orders reads the conditions of the approval before (ADR 0021).
    await task.conditions.getByText('Charge the training').waitFor()
    await task.claim()
    await task.fill('po_number', 'PO-2027-00418')
    const day = task.answer('expected_delivery').locator('input').first()
    await day.fill('3/30/2027')
    await day.press('Enter')
    await act(
      james,
      'issues the order',
      () => task.decide('issue'),
      () => desk.result.getByText(/^Issued order /).waitFor()
    )
    await james.close()

    /* ---- Monica gets the result ---- */

    await act(
      monica,
      'hears of the result',
      () => notes.open(),
      () =>
        notes
          .about(number)
          .getByText(/complete/i)
          .first()
          .waitFor()
    )
    await act(
      monica,
      'opens the result',
      () => notes.follow(number),
      () => monica.page.locator('header [data-status="completed"]').first().waitFor()
    )
    const result = requestScreen(monica.page, origin)
    await result.conditions.getByText('Charge the training').waitFor()
    expect((await result.steps()).map(([, state]) => state)).toEqual(
      Array.from({ length: 7 }, () => 'completed')
    )
    // The operating budget pays, so no sponsor has to agree.
    expect(await result.parts()).toEqual([
      ['information_security', 'approved'],
      ['sponsored_programs', 'skipped'],
      ['installation', 'approved'],
    ])
    let pdf: Buffer | undefined
    await act(
      monica,
      'downloads the PDF',
      async () => {
        pdf = await result.downloadPdf()
      },
      async () => undefined
    )
    expect(pdf?.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdf?.length).toBeGreaterThan(5_000)

    /* ---- Eric reads the whole story ---- */

    const eric = await enter('Eric Halvorsen')
    const log = auditScreen(eric.page, origin)
    await go(eric.page, 'Audit log')
    await log.rows.first().waitFor()
    await act(
      eric,
      'finds the story in the audit log',
      () => log.search(number),
      () => log.only(number)
    )
    const story = (await log.actions()).join('\n')
    expect(story.match(/Submitted a request/g)).toHaveLength(2)
    expect(story).toMatch(/Returned/)
    await act(
      eric,
      'opens one event',
      () => log.rows.first().click(),
      () => log.entry.waitFor()
    )
    await act(
      eric,
      'opens the report of the form',
      async () => {
        await go(eric.page, 'Reports')
        await eric.page
          .getByRole('main')
          .getByRole('link', { name: 'Purchase requisition' })
          .first()
          .click()
      },
      () => reportScreen(eric.page, origin).steps.waitFor()
    )
  })
}, 300_000)

test('S18 WF-2 a refusal says why to the person who asked', async () => {
  await open().journey('B', async (journey) => {
    const { origin, enter, act } = journey
    const monica = await enter('Monica Alvarez')
    const what = chairs('Task chairs for the reading room')
    const number = await filePurchase(journey, monica, what)

    const diane = await enter('Diane Kaplan')
    const inbox = inboxScreen(diane.page, origin)
    await inbox.about(what.title).click()
    const reason = 'The reading room closes in March. Ask again for the new room.'
    await act(
      diane,
      'rejects it with a reason',
      () => inbox.request.refuse('reject', reason, 'Reject request'),
      () => inbox.result.getByText(/^Rejected /).waitFor()
    )

    const own = requestScreen(monica.page, origin)
    // Her page is open since she submitted: it changes by itself (RT-1).
    await act(
      monica,
      'sees it end on the open page',
      async () => undefined,
      () => own.becomes('rejected')
    )
    await own.banner(/^Rejected by Diane Kaplan/).waitFor()
    await own.banner(reason).waitFor()
    const notes = bell(monica.page)
    await act(
      monica,
      'reads why in the notifications',
      () => notes.open(),
      () => notes.about(number).getByText(reason).first().waitFor()
    )
    await monica.page.keyboard.press('Escape')
    const form = newRequestScreen(monica.page, origin)
    await act(
      monica,
      'starts again from it',
      () => own.again.click(),
      () => form.copied.waitFor()
    )
    expect(await form.missing(), 'every answer came along').toBe(0)
    await form.write('delivery_location', 'Whitlock Hall, room 204, the new reading room')
    await form.saved()
    await form.toReview()
    await act(monica, 'submits the new one', () => form.next.click(), arrived(monica.page))
    expect(await numberSaid(monica.page)).not.toBe(number)
  })
}, 180_000)
