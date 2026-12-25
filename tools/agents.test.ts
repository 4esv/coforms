import { expect, test } from 'vitest'
import { apply } from '../engine/apply.js'
import type { Log, Operation } from '../engine/operation.js'
import { type ActingPrincipal, INTENT_TYPES, resolveClientOperation } from '../server/intents.js'
import {
  directory,
  exampleTeamState,
  grantsOfPerson,
  INSTANCE_ID,
  LEE,
  samValues,
  seedApproved,
  seedClaimed,
  seedSubmitted,
} from '../stories/example-flow.js'

// Issue #315, S19, AG-1 to AG-4, ADR 0035: what an agent may do, on Sam's
// request that waits at the registrar step.

const values = samValues(2)
const waiting = seedApproved(seedSubmitted(exampleTeamState(), values), values)

/** Post one intent as Lee, through an agent when there is one. */
const post = (log: Log, body: Record<string, unknown>, agent?: Record<string, unknown>) =>
  resolveClientOperation(
    {
      log,
      principal: {
        id: LEE,
        groups: [],
        ...(agent === undefined ? {} : { agent }),
      } as ActingPrincipal,
      grants: grantsOfPerson(LEE),
      resolver: () => directory(values),
      now: () => 10,
    },
    { id: 'op-agent', at: 10, ...body }
  )

const helper = {
  id: 'agent-1',
  name: 'Desk helper',
  person: LEE,
  may: ['read', 'build', 'fill', 'submit', 'prepare'],
  flows: ['*'],
  expiresAt: 1000,
  createdAt: 0,
}

test.fails('#315 AG-2 an event keeps the agent through which its actor did it', () => {
  const operation = { id: 'a', type: 'x@1', at: 1, actor: LEE, via: 'agent-1', payload: {} }
  const { log } = apply(operation as Operation, waiting)
  expect(log.at(-1)).toMatchObject({ actor: LEE, via: 'agent-1' })
})

test.fails('#315 AG-3 no key decides, whatever it allows', () => {
  const held = seedClaimed(waiting, LEE)
  const payload = { instanceId: INSTANCE_ID, version: 4, outcome: 'approve', values: {} }
  expect(post(held.log, { type: 'step.completed@1', payload })).toHaveProperty('operation')
  expect(post(held.log, { type: 'step.completed@1', payload }, helper)).toMatchObject({
    status: 403,
    code: 'agent-refused',
  })
})

test.fails('#315 AG-4 an agent prepares a decision, and the task stays as it is', () => {
  expect(INTENT_TYPES).toContain('task.prepared@1')
  const because = [{ field: 'overload_credits' }, { text: 'Two credits are within the limit.' }]
  const payload = { instanceId: INSTANCE_ID, version: 3, outcome: 'approve', because }
  expect(post(waiting.log, { type: 'task.prepared@1', payload }, helper)).toMatchObject({
    operation: { actor: LEE, via: 'agent-1', payload: { step: 'registrar', forPerson: LEE } },
  })
})
