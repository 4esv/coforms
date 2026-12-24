import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID } from '../example-flow.js'
import { CANCEL_REASON, guiGolden, guiSeed, WITHDRAW_REASON } from './scenario.js'

// ADR 0025, S13, WF-4, WF-5, AC-5: Sam withdraws and Priya cancels, each with a reason,
// and each takes it back.

test(
  'S13 on the request screen: withdraw, cancel, and undo both',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.withdraw(WITHDRAW_REASON)
            await request.becomes('withdrawn')
            await request.banner(WITHDRAW_REASON).waitFor()
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.reopen()
            await request.becomes('in-review')
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.cancel(CANCEL_REASON)
            await request.becomes('cancelled')
            await request.banner(CANCEL_REASON).waitFor()
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.reopen()
            await request.becomes('in-review')
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
