import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID } from '../example-flow.js'
import { guiGolden, guiSeed, REASON, RECORD } from './scenario.js'

// ADR 0025, S16, WF-5, A2, I4: Lee undoes an approval with a reason, the history keeps
// both, and after the final step nothing can be undone.

test(
  'S16 on the request screen: undo an approval, approve again, and no undo after the last step',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.show('activity')
            await request.undo(REASON)
            await request.page
              .locator('[data-timeline-type="step.completed@1"][data-timeline-undone]')
              .waitFor()
            await request.show('overview')
            await request.stepIs('registrar', 'opened')
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.decide('approve')
            await request.stepIs('archive', 'unopened')
          },
        },
        { instance: INSTANCE_ID, act: (request) => request.claim() },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.decide(RECORD)
            await request.becomes('completed')
            await request.show('activity')
            await request.event('step.completed@1').first().waitFor()
            if ((await request.mayUndo.count()) > 0)
              throw new Error('the final step offers an undo')
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
