import { expect, test } from 'vitest'
import { emptyState } from '../engine/apply.js'
import { resolveClientOperation } from '../server/intents.js'

// Issue #318, S21, AS-8, ADR 0038: a person is away, and another one stands in.

test.fails('#318 a person names a stand-in for a period as an attributed change (S21, AS-8, I14)', () => {
  const now = Date.UTC(2026, 6, 1, 12)
  const result = resolveClientOperation(
    {
      log: emptyState.log,
      principal: { id: 'user:okafor', groups: [] },
      grants: [],
      resolver: () => () => [],
      now: () => now,
    },
    {
      id: 'op-1',
      type: 'config.absence.changed@1',
      at: now,
      payload: {
        change: 'set',
        standIn: 'user:lin',
        from: '2026-07-01',
        until: '2026-07-14',
      },
    }
  )
  expect(result).toMatchObject({
    operation: {
      actor: 'user:okafor',
      payload: { person: 'user:okafor', standIn: 'user:lin', flows: ['*'] },
    },
  })
})
