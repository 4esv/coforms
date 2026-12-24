import { expect, test } from 'vitest'
import { COMMENT_ADDED, commentsOf } from '../engine/comments.js'
import { DEFINITION_PUBLISHED, publishedByHash, publishedFlow } from '../engine/flow.js'
import { type Event, eventsOfInstance } from '../engine/operation.js'

// Issue #226, I4: a list of instances reads the log once, and a log that grew
// is indexed again.

const event = (seq: number, instanceId?: unknown): Event => ({
  seq,
  operationId: `op-${seq}`,
  type: 'step.claimed@1',
  at: seq,
  payload: instanceId === undefined ? {} : { instanceId },
})

test('I4 the events of an instance are its own, in log order, also after the log grew', () => {
  const log = [event(1, 'a'), event(2, 'b'), event(3), event(4, 'a'), event(5, 7)]
  expect(eventsOfInstance(log, 'a').map(({ seq }) => seq)).toEqual([1, 4])
  expect(eventsOfInstance(log, 'constructor')).toEqual([])
  log.push(event(6, 'a'))
  expect(eventsOfInstance(log, 'a').map(({ seq }) => seq)).toEqual([1, 4, 6])
})

test('I4 the events of 5,000 instances take one pass over the log', () => {
  const log = Array.from({ length: 50_000 }, (_, index) => event(index + 1, `i-${index % 5000}`))
  const started = performance.now()
  let found = 0
  for (let index = 0; index < 5000; index += 1) found += eventsOfInstance(log, `i-${index}`).length
  expect(found).toBe(50_000)
  // A filter for each instance takes more than two seconds here.
  expect(performance.now() - started).toBeLessThan(1000)
})

const publication = (seq: number, slug: string, version: number): Event => ({
  seq,
  operationId: `op-${seq}`,
  type: DEFINITION_PUBLISHED,
  at: seq,
  payload: { slug, version, contentHash: `${slug}-${version}`, definition: { steps: [] } },
})

test('DF-2 the newest version of a form is found, also after the log grew', () => {
  const log = [publication(1, 'a', 1), event(2, 'i'), publication(3, 'b', 1)]
  expect(publishedFlow(log, 'a')?.version).toBe(1)
  expect(publishedByHash(log, 'a-2')).toBeUndefined()
  log.push(publication(4, 'a', 2))
  expect(publishedFlow(log, 'a')?.version).toBe(2)
  expect(publishedByHash(log, 'a-1')?.version).toBe(1)
  expect(publishedByHash(log, 'a-2')?.slug).toBe('a')
})

test('VT-8 DF-2 the comments and the version of 5,000 requests take one pass over the log', () => {
  const log = [
    publication(1, 'a', 1),
    ...Array.from({ length: 50_000 }, (_, index) => ({
      ...event(index + 2, `i-${index % 5000}`),
      type: COMMENT_ADDED,
      actor: 'somebody',
      payload: { instanceId: `i-${index % 5000}`, text: 'a word' },
    })),
  ]
  const started = performance.now()
  let found = 0
  for (let index = 0; index < 5000; index += 1) {
    found += commentsOf(log, `i-${index}`).length
    expect(publishedByHash(log, 'a-1')?.version).toBe(1)
  }
  expect(found).toBe(50_000)
  // The audit log as CSV asked both for every request and took a minute (AC-6).
  expect(performance.now() - started).toBeLessThan(1000)
})
