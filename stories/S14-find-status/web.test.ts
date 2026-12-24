import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { ADVISOR_STEP, INSTANCE_ID, SAM } from '../example-flow.js'
import { guiGolden, guiSeed, SEND_BACK_COMMENT } from './scenario.js'

// ADR 0025, S14, VT-2, VT-3, VT-4, I8: the difference between waiting and opened, the
// skipped step, and what the person who asked reads of a note between the others.

test(
  'S14 on the request screen: claim, release, return, and the status that the requester reads',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.becomes('waiting')
            await request.claim()
            await request.becomes('in-review')
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.release()
            await request.becomes('waiting')
          },
        },
        { instance: INSTANCE_ID, act: (request) => request.claim() },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            const form = await request.openReturn()
            await form.choose('Advisor')
            await form.write(SEND_BACK_COMMENT)
            await form.send()
            await request.stepIs(ADVISOR_STEP, 'sent-back')
          },
        },
        {
          instance: INSTANCE_ID,
          actor: SAM,
          steps: 0,
          act: async (request) => {
            await request.becomes('returned')
            await request.stepIs('request', 'completed')
            await request.stepIs(ADVISOR_STEP, 'sent-back')
            await request.stepIs('chair', 'skipped')
            for (const panel of ['overview', 'activity'] as const) {
              await request.show(panel)
              if ((await request.page.getByText(SEND_BACK_COMMENT).count()) > 0) {
                throw new Error(`Sam reads the note to the advisor under ${panel} (I8)`)
              }
            }
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
