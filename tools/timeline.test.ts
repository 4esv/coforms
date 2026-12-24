// Issue #246, S15, VT-5, VT-6, I4, I6, I13: the timeline projection that the
// instance timeline and the change feed serve. One event becomes one entry,
// and the entry carries the step and the comment when the payload carries them,
// the flow when the event names one, and only the operation, time and outcome
// of a connector call. The projection reads no second store (I4).

import { expect, test } from 'vitest'
import type { Event } from '../engine/operation.js'
import {
  CONNECTOR_CALLED,
  flowOf,
  isConfigChange,
  timeline,
  timelineFor,
} from '../engine/timeline.js'

const SAM = 'user:sam'
const SLUG = 'course-overload'
const AT = 1_700_000_000_000

/** One event of the test log, in the one global order (I4). */
function event(seq: number, type: string, payload: Readonly<Record<string, unknown>>): Event {
  return { seq, operationId: `op-${seq}`, type, at: AT + seq * 60_000, actor: SAM, payload }
}

test('VT-5 AS-3 the entry of a takeover carries its reason, which the event names `why`', () => {
  const taken = { instanceId: 'inst-1', step: 'registrar', from: SAM, to: 'user:lee' }
  expect(
    timeline([event(1, 'step.taken-over@1', { ...taken, when: AT, why: 'Out until Monday' })])
  ).toMatchObject([{ step: 'registrar', reason: 'Out until Monday' }])
})

test('#246 VT-5 an entry carries the step and the comment of its payload', () => {
  const log = [
    event(1, 'step.claimed@1', { instanceId: 'inst-1', step: 'request', holder: SAM }),
    event(2, 'step.sent-back@1', {
      instanceId: 'inst-1',
      from: 'advisor',
      to: 'request',
      comment: 'Attach your degree audit',
    }),
  ]

  // A claim carries its step; a send back carries the step it reopens as `to`,
  // which is where the note sits (WF-3, S11).
  expect(timeline(log)).toEqual([
    {
      seq: 1,
      at: AT + 60_000,
      actor: SAM,
      type: 'step.claimed@1',
      step: 'request',
    },
    {
      seq: 2,
      at: AT + 120_000,
      actor: SAM,
      type: 'step.sent-back@1',
      step: 'request',
      comment: 'Attach your degree audit',
    },
  ])
})

test('#246 VT-6 an entry names the flow that its event carries', () => {
  const log = [
    event(1, 'config.flow.title@1', { flow: SLUG, title: 'Course Overload' }),
    event(2, 'config.definition.published@1', { slug: SLUG, version: 1 }),
    event(3, 'config.grant.changed@1', {
      principal: SAM,
      scopes: ['instance.start'],
      resource: `flow:${SLUG}`,
    }),
  ]

  expect(timeline(log).map((entry) => entry.flow)).toEqual([SLUG, SLUG, SLUG])
  expect(log.map((entry) => flowOf(entry))).toEqual([SLUG, SLUG, SLUG])
  expect(log.map((entry) => isConfigChange(entry.type))).toEqual([true, true, true])
  expect(isConfigChange('step.claimed@1')).toBe(false)

  // The feed keeps only the matching entries, in log order (VT-6).
  expect(timelineFor(log, { flow: SLUG, type: 'config.definition.published@1' })).toEqual([
    {
      seq: 2,
      at: AT + 120_000,
      actor: SAM,
      type: 'config.definition.published@1',
      flow: SLUG,
    },
  ])
})

test('#246 I13 a connector call carries no response body', () => {
  const call = {
    operation: 'send-assignment',
    time: AT,
    outcome: 'sent',
    body: { to: 'sam@example.org' },
  }
  const entry = timeline([event(1, CONNECTOR_CALLED, call)])[0]

  expect(entry?.call).toEqual({ operation: 'send-assignment', time: AT, outcome: 'sent' })
  expect(JSON.stringify(entry)).not.toContain('sam@example.org')
})

test('#290 VT-6 the feed pages from the newest entry and keeps one kind', () => {
  const log = [
    event(1, 'config.definition.published@1', { slug: SLUG, version: 1 }),
    event(2, 'config.team.changed@1', { team: 'chairs', change: 'member-added', member: 'okafor' }),
    event(3, 'instance.started@1', { instanceId: 'inst-1', flow: SLUG }),
    event(4, 'step.claimed@1', { instanceId: 'inst-1', step: 'advisor', holder: SAM }),
    event(5, 'instance.started@1', { instanceId: 'inst-2', flow: 'other' }),
    event(6, 'step.claimed@1', { instanceId: 'inst-2', step: 'desk', holder: SAM }),
  ]
  const seqs = (filter: Parameters<typeof timelineFor>[1]) =>
    timelineFor(log, filter).map((entry) => entry.seq)

  expect(seqs({}), 'the log order stays the default (I4)').toEqual([1, 2, 3, 4, 5, 6])
  expect(seqs({ order: 'desc', limit: 2 })).toEqual([6, 5])
  expect(seqs({ order: 'desc', limit: 2, before: 5 })).toEqual([4, 3])
  expect(seqs({ kind: 'forms' })).toEqual([1])
  expect(seqs({ kind: 'people' })).toEqual([2])
  expect(seqs({ kind: 'submissions' })).toEqual([3, 4, 5, 6])

  // A step belongs to the flow that its submission runs.
  expect(seqs({ flow: SLUG })).toEqual([1, 3, 4])
  expect(timelineFor(log, { flow: 'other', type: 'step.claimed@1' })[0]).toMatchObject({
    flow: 'other',
    instance: 'inst-2',
  })
  expect(timelineFor(log, { kind: 'people' })[0]).toMatchObject({
    team: 'chairs',
    change: 'member-added',
    person: 'okafor',
  })
})

test('#290 VT-4 the feed tells nobody but the starter of a draft', () => {
  const log = [
    event(1, 'instance.started@1', { instanceId: 'draft', flow: SLUG }),
    event(2, 'draft.edited@1', { instanceId: 'draft', values: {} }),
    event(3, 'instance.started@1', { instanceId: 'sent', flow: SLUG }),
    event(4, 'instance.submitted@1', { instanceId: 'sent', step: 'request' }),
  ]
  const seqs = (reader: string) =>
    timelineFor(log, { flow: SLUG, reader }).map((entry) => entry.seq)
  expect(seqs('user:owner')).toEqual([3, 4])
  expect(seqs(SAM)).toEqual([1, 2, 3, 4])
})

test('I14 a change that arrived long after its own time says when it was received', () => {
  const decided = (at: number, receivedAt?: number): Event => ({
    seq: 1,
    operationId: 'op-1',
    type: 'step.decided@1',
    at,
    actor: 'user:lin',
    payload: { instanceId: 'inst-1', step: 'chair', outcome: 'approve' },
    ...(receivedAt === undefined ? {} : { receivedAt }),
  })
  const now = 1_800_000_000_000
  const received = (event: Event) => timeline([event])[0]?.receivedAt
  expect(received(decided(now - 365 * 86_400_000, now))).toBe(now)
  expect(received(decided(now - 5 * 60_000, now))).toBeUndefined()
  expect(received(decided(now))).toBeUndefined()
})
