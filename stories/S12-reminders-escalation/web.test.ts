import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID, OKAFOR } from '../example-flow.js'
import { guiGolden, guiSeed } from './scenario.js'

// ADR 0025, S12, VT-2, SE-3: Dr. Okafor reads on his task what the worker recorded, the
// due time, the reminder and the escalation, and approves.

test(
  'S12 on the request screen: due, reminded and escalated, then approved',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          actor: OKAFOR,
          steps: 0,
          act: async (request) => {
            await request.stepIs('advisor', 'opened')
            for (const words of [/^Due|overdue$/, /^Reminder sent/, /^Escalated/]) {
              await request.step('advisor').getByText(words).first().waitFor()
            }
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.decide('approve')
            await request.toast.waitFor()
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
