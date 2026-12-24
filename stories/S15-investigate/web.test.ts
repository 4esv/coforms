import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID, PRIYA } from '../example-flow.js'
import { guiGolden, guiSeed } from './scenario.js'

// ADR 0025, S15, VT-5, DF-6, I4: Priya reads the log of a request with the changes of its
// form in one order, and Dr. Okafor claims and approves.

test(
  'S15 on the request screen: the audit log with the changes of the form, claim, approve',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          actor: PRIYA,
          steps: 0,
          act: async (request) => {
            await request.show('activity')
            await request.auditLog()
            await request.withFormChanges()
            for (const type of ['definition.published', 'grant.changed', 'team.changed']) {
              await request.event(`config.${type}@1`).first().waitFor()
            }
            const order = (await request.history()).map((event) => event.seq)
            if (order.some((seq, index) => index > 0 && seq >= (order[index - 1] ?? 0))) {
              throw new Error(`the log is out of order: ${order}`)
            }
          },
        },
        { instance: INSTANCE_ID, act: (request) => request.claim() },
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
