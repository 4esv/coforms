import { afterAll, beforeAll, expect, test } from 'vitest'
import { builderScreen } from '../tools/ui/builder.js'
import { inboxScreen } from '../tools/ui/inbox.js'
import { newRequestScreen } from '../tools/ui/new-request.js'
import { words } from '../tools/ui/parts.js'
import { requestScreen } from '../tools/ui/request.js'
import { type Campus, chairs, filePurchase, fillPurchase, openCampus, STEP } from './journey.js'

// S01, S03, S04, FM-5, RT-2, ADR 0025: two people edit one form at the same
// time and publish it. A new request takes the new route, an open one keeps its own.

let campus: Campus | undefined
let failed: unknown

beforeAll(async () => {
  campus = await openCampus('journey_form').catch((error: unknown) => {
    failed = error
    return undefined
  })
}, 240_000)

afterAll(() => campus?.stop())

const FORM = 'purchase-requisition'

test('S04 FM-5 two people change a form together, and an open request keeps its route', async () => {
  if (campus === undefined) throw failed ?? new Error('integration: the campus did not open')
  await campus.journey('D', async (journey) => {
    const { origin, enter, act } = journey
    const monica = await enter('Monica Alvarez')
    const before = chairs('Chairs for the seminar room')
    await filePurchase(journey, monica, before)

    /* ---- Two people in one form ---- */

    const eric = await enter('Eric Halvorsen')
    const angela = await enter('Angela Whitfield')
    const workflow = builderScreen(eric.page, origin)
    const fields = builderScreen(angela.page, origin)
    await workflow.open(FORM, 'workflow')
    await fields.open(FORM, 'fields')
    await act(
      eric,
      'sees that Angela is there',
      async () => undefined,
      () => workflow.here('Angela Whitfield').waitFor()
    )
    await Promise.all([
      act(
        eric,
        'adds a step',
        () => workflow.addStepAfter(STEP.department, 'Budget check'),
        () => workflow.step('budget_check').waitFor()
      ),
      act(
        angela,
        'renames a field',
        () => fields.label('delivery_location', 'Building and room'),
        () => fields.field('delivery_location').getByText('Building and room').first().waitFor()
      ),
    ])
    await workflow.assign('Linda Prescott')
    await workflow.assignees.getByText('Linda Prescott').first().waitFor()
    await workflow.saved()
    await fields.saved()

    /* ---- Angela reads both changes and publishes ---- */

    const publish = await fields.openPublish()
    await act(
      angela,
      'reads what goes live',
      async () => undefined,
      () =>
        publish.dialog
          .getByText(/Budget check/)
          .first()
          .waitFor()
    )
    expect(await words(publish.dialog)).toContain('Building and room')
    await act(
      angela,
      'publishes',
      () => publish.send(),
      () => fields.standing.getByText('Version 2, no unpublished changes').waitFor()
    )

    /* ---- A new request takes the new route ---- */

    const after = chairs('Chairs for the graduate office')
    const form = newRequestScreen(monica.page, origin)
    await form.begin('Purchase requisition')
    await form.row('delivery_location').getByText('Building and room').first().waitFor()
    expect(await words(form.route)).toMatch(
      new RegExp(`${STEP.department}.*Budget check.*${STEP.procurement}`)
    )
    await fillPurchase(form, after)
    await form.toReview()
    await form.submit()

    const diane = await enter('Diane Kaplan')
    const inbox = inboxScreen(diane.page, origin)
    for (const [what, next, who] of [
      [before, STEP.procurement, 'James Caldwell'],
      [after, 'Budget check', 'Linda Prescott'],
    ] as const) {
      await inbox.about(what.title).click()
      await diane.page.getByText(what.title).first().waitFor()
      await act(
        diane,
        `approves and it goes to ${next}`,
        () => inbox.request.decide('approve'),
        () => inbox.result.getByText(new RegExp(`Now with .*${who}`)).waitFor()
      )
    }
    const linda = await enter('Linda Prescott')
    const desk = inboxScreen(linda.page, origin)
    await desk.about(after.title).click()
    await act(
      linda,
      'approves at the new step',
      () => desk.request.decide('approve'),
      () => desk.result.getByText(/Now with .*James Caldwell/).waitFor()
    )
    expect(await desk.about(before.title).count(), 'the older request never came to her').toBe(0)
    // The page of the newer request shows the step between the two others.
    const own = requestScreen(monica.page, origin)
    await own.stepIs('budget_check', 'completed')
  })
}, 240_000)
