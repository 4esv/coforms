import { describe, expect, it } from 'vitest'
import type { Event } from '../../../client/client.js'
import { auditOf, earlierOf, revisionsOf, rowsChanged, same } from './history.js'
import { eventWords } from './sentences.js'

const event = (
  seq: number,
  type: string,
  payload: Record<string, unknown>,
  actor = 'ann'
): Event => ({
  seq,
  operationId: `op-${seq}`,
  type,
  at: seq * 1000,
  actor,
  payload,
})

const round = [
  event(1, 'instance.started@1', { values: { trip: 'Leeds' } }),
  event(2, 'instance.submitted@1', { step: 'request', values: { trip: 'Leeds', total: 40 } }),
  event(
    3,
    'step.completed@1',
    { step: 'manager', values: { note: 'Fine' }, outcome: 'approve' },
    'bo'
  ),
  event(4, 'step.sent-back@1', { from: 'finance', to: 'request', comment: 'Too much' }, 'cy'),
  event(5, 'instance.submitted@1', { step: 'request', values: { trip: 'Leeds', total: 30 } }),
  event(
    6,
    'step.completed@1',
    { step: 'manager', values: { note: 'Fine' }, outcome: 'approve' },
    'bo'
  ),
]

describe('the versions of a request', () => {
  it('compares an answer after a return with the one before it', () => {
    expect(revisionsOf(round)).toEqual([
      {
        step: 'request',
        version: 2,
        at: 5000,
        by: 'ann',
        returned: { by: 'cy', at: 4000, comment: 'Too much', from: 'finance' },
        changes: [{ key: 'total', before: 40, after: 30 }],
      },
    ])
    expect(earlierOf(revisionsOf(round)).get('total')?.before).toBe(40)
  })

  it('leaves out what was undone', () => {
    const undone = [...round.slice(0, 4), event(5, 'event.undone@1', { eventId: 4 }, 'cy')]
    expect(revisionsOf(undone)).toEqual([])
    expect(auditOf(undone)[3]?.undone).toBe(true)
  })

  it('names the answers that each event changed', () => {
    expect(auditOf(round).map((entry) => entry.changes.map((change) => change.key))).toEqual([
      ['trip'],
      ['total'],
      ['note'],
      [],
      ['total'],
      [],
    ])
  })

  it('counts what an agent proposed as no answer (AG-4)', () => {
    const [start] = round
    const proposed = event(2, 'task.prepared@1', { values: { trip: 'Paris' }, outcome: 'approve' })
    const submitted = event(3, 'instance.submitted@1', { values: { trip: 'Leeds' } })
    expect(
      auditOf([start as Event, proposed, submitted]).map(({ changes }) => changes.length)
    ).toEqual([1, 0, 0])
    expect(
      eventWords({ type: 'task.prepared@1', step: 'review', outcome: 'approve' }, 'form')
    ).toBe('prepared a decision (Review)')
  })

  it('knows the same answer', () => {
    expect(same({ a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true)
    expect(same('', undefined)).toBe(true)
    expect(same([1, 2], [2, 1])).toBe(false)
  })

  it('finds the rows of a table that differ', () => {
    expect(rowsChanged([{ n: 1 }, { n: 2 }], [{ n: 1 }, { n: 3 }, { n: 4 }])).toEqual([
      { row: 2, before: { n: 2 }, after: { n: 3 } },
      { row: 3, after: { n: 4 } },
    ])
  })
})
