import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { ADVISOR_STEP, INSTANCE_ID } from '../example-flow.js'
import { COMMENT, guiGolden, guiSeed, JORDAN_COMMENT } from './scenario.js'

// ADR 0025, S11, WF-3, AC-4, I8: Dr. Okafor returns the request with a note, Sam corrects
// it, both decide, and Jordan, who may only return, returns it to the advisor.

test(
  'S11 on the request screen: return with a note, and return to a chosen step',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            const form = await request.openReturn()
            await form.write(COMMENT)
            await form.send()
            await request.closedTo.waitFor()
          },
        },
        { instance: INSTANCE_ID, steps: 2, act: 'the draft is the screen of lane b-forms' },
        { instance: INSTANCE_ID, act: (request) => request.claim() },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.decide('approve')
            await request.stepIs('registrar', 'unopened')
          },
        },
        { instance: INSTANCE_ID, act: (request) => request.claim() },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            const offered = await request.outcomes()
            if (offered.length > 0) throw new Error(`Jordan may only return, not ${offered}`)
            const form = await request.openReturn()
            await form.choose('Advisor')
            await form.write(JORDAN_COMMENT)
            await form.send()
            await request.stepIs(ADVISOR_STEP, 'sent-back')
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
