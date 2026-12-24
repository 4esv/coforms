import { test } from 'vitest'
import { proveWebPath } from '../../tools/harness/web-runner.js'
import { INSTANCE_ID } from '../example-flow.js'
import { guiGolden, guiSeed } from './scenario.js'

// ADR 0025, S09, S16, WF-5, I8: Lee claims the registrar task, takes the claim back,
// claims again and approves, on the request screen.

test(
  'S09 on the request screen: claim, claim again after an undo, approve',
  () =>
    proveWebPath(
      guiGolden,
      [
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.becomes('waiting')
            await request.stepIs('registrar', 'unopened')
            await request.claim()
            await request.becomes('in-review')
          },
        },
        {
          instance: INSTANCE_ID,
          act: 'the screen offers no undo of a claim: neither the toast nor the summary of Activity',
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.becomes('waiting')
            await request.claim()
            await request.stepIs('registrar', 'opened')
          },
        },
        {
          instance: INSTANCE_ID,
          act: async (request) => {
            await request.decide('approve')
            await request.becomes('completed')
          },
        },
      ],
      guiSeed()
    ),
  120_000
)
