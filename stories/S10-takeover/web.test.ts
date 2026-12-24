import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID } from '../example-flow.js'
import { guiGolden, guiSeed, REASON, UNDO_REASON } from './scenario.js'

// ADR 0025, S10, AS-3, WF-5: Ana takes the registrar task over from Lee, and Lee undoes it
// from the history with a reason.

test(
  'S10 on the request screen: take over with a reason, and undo it from the history',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.takeOver(REASON)
            await request.outcome('approve').waitFor()
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.show('activity')
            await request.event('step.taken-over@1').getByText(REASON).waitFor()
            await request.undo(UNDO_REASON)
            await request.outcome('approve').waitFor()
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
