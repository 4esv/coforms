import { expect, test } from 'vitest'
import { instanceOf } from '../engine/instances.js'
import { notificationsOf } from '../engine/notifications.js'
import { partsIn } from '../engine/parts.js'
import { reassign } from '../engine/reassign.js'
import { timeline } from '../engine/timeline.js'
import type { IntentResult } from '../server/intents.js'
import {
  DANA,
  DAY,
  decides,
  formOf,
  ID,
  LIN,
  LINS,
  OKAFOR,
  OKAFORS,
  SAM,
  SLUG,
  world,
} from './standInWorld.js'

// Issues #315, #317 and #318, S19, S20, S21, AG-4, AS-7, AS-8, WF-6: the parts
// of a step with an agent, with a stand-in, and with both. Okafor is in legal
// and in finance, Dana in finance, and Lin, who stands in for Okafor, is in the
// office that installs things.

const PARTS = formOf({
  label: 'Reviews',
  fields: [{ key: 'summary', control: 'text' }],
  parts: [
    { key: 'legal', label: 'Legal', targets: [{ user: OKAFOR }] },
    {
      key: 'finance',
      targets: [{ user: OKAFOR }, { user: DANA }],
      completion: 'all',
    },
    { key: 'office', targets: [{ user: LIN }] },
  ],
})
const at = (away = true) => world(PARTS, { away, grants: [decides(LIN)] })

const why = (result: IntentResult): string => ('error' in result ? result.error : 'accepted')
const idOf = (result: IntentResult): string => {
  if (!('operation' in result)) throw new Error(why(result))
  return result.operation.id
}
const PREPARED = 'task.prepared@1'

test('#317 AG-4 WF-6 an agent names the part when its person is in more than one', () => {
  const run = at(false)
  expect(run.prepare(OKAFOR, OKAFORS)).toMatchObject({ status: 400 })
  expect(why(run.prepare(OKAFOR, OKAFORS))).toMatch(/legal and finance; name the part/)
  expect(why(run.prepare(OKAFOR, OKAFORS, { part: 'tax' }))).toMatch(/has no part tax; it has/)
  expect(run.prepare(OKAFOR, OKAFORS, { part: 'office' })).toMatchObject({ status: 403 })
  expect(run.prepare(OKAFOR, OKAFORS, { part: 'legal' })).toHaveProperty('operation')
  expect(run.last()).toMatchObject({ type: PREPARED, via: OKAFORS.id, payload: { part: 'legal' } })
  // The only part of a person needs no name, and the event says it.
  expect(run.prepare(LIN, LINS)).toHaveProperty('operation')
  expect(run.last().payload.part).toBe('office')
})

test('#317 AG-4 WF-6 I8 a prepared decision is for one part, and only its people read it', () => {
  const run = at(false)
  const legal = idOf(run.prepare(OKAFOR, OKAFORS, { part: 'legal' }))
  const finance = idOf(run.prepare(OKAFOR, OKAFORS, { part: 'finance', comment: 'Paid' }))
  const shown = (person: string) =>
    (run.view(person)?.prepared ?? []).map(({ id, part }) => [part, id])
  expect(shown(OKAFOR)).toEqual([
    ['finance', finance],
    ['legal', legal],
  ])
  // Dana decides on finance, and Lin and the starter on neither.
  expect(shown(DANA)).toEqual([['finance', finance]])
  expect([shown(LIN), shown(SAM)]).toEqual([[], []])
  const read = (person: string) =>
    run
      .reads(person)
      .filter(({ type }) => type === PREPARED)
      .map(({ payload }) => payload.part)
  expect([read(OKAFOR), read(DANA), read(LIN)]).toEqual([['legal', 'finance'], ['finance'], []])
  // A second one takes the place of the first in its part alone.
  const again = idOf(run.prepare(OKAFOR, OKAFORS, { part: 'finance' }))
  expect(shown(OKAFOR)).toEqual([
    ['finance', again],
    ['legal', legal],
  ])
})

test('#317 AG-4 WF-6 a prepared decision ends with the decision on its part, and an undo brings it back', () => {
  const run = at(false)
  const legal = idOf(run.prepare(OKAFOR, OKAFORS, { part: 'legal' }))
  const finance = idOf(run.prepare(OKAFOR, OKAFORS, { part: 'finance' }))
  const parts = () => (run.view(OKAFOR)?.prepared ?? []).map(({ part }) => part)
  const wrong = run.decide(OKAFOR, 'legal', { prepared: { id: finance } })
  expect(why(wrong)).toMatch(/nothing with that id was prepared for you/)
  const comment = 'Within the limit'
  expect(run.decide(OKAFOR, 'legal', { comment, prepared: { id: legal } })).toHaveProperty(
    'operation'
  )
  const decided = run.last()
  expect(decided.payload).toMatchObject({ part: 'legal', prepared: { id: legal, changed: false } })
  expect(parts()).toEqual(['finance'])
  expect(run.prepare(OKAFOR, OKAFORS, { part: 'legal' })).toMatchObject({ status: 409 })
  const undo = { eventId: decided.seq, reason: 'Too early' }
  expect(run.act(OKAFOR, 'event.undone@1', undo)).toHaveProperty('operation')
  expect(parts()).toEqual(['finance', 'legal'])
  // What the person sets aside is gone from that part.
  expect(run.act(OKAFOR, 'task.prepared-dismissed@1', { prepared: legal })).toHaveProperty(
    'operation'
  )
  expect(run.last().payload).toMatchObject({ part: 'legal', prepared: legal })
  expect(parts()).toEqual(['finance'])
})

test('#317 AG-4 WF-6 a part that others approved has nothing prepared left', () => {
  const form = formOf({
    fields: [{ key: 'summary', control: 'text' }],
    parts: [
      { key: 'legal', targets: [{ user: OKAFOR }, { user: DANA }] },
      { key: 'office', targets: [{ user: LIN }] },
    ],
  })
  const run = world(form, { away: false })
  idOf(run.prepare(OKAFOR, OKAFORS))
  expect(run.view(OKAFOR)?.prepared).toHaveLength(1)
  expect(run.decide(DANA, 'legal')).toHaveProperty('operation')
  expect(run.view(OKAFOR)?.prepared).toBeUndefined()
})

test('#318 AS-8 WF-6 a stand-in decides in each part for the one who is away, and in their own for themselves', () => {
  const run = at()
  const mine = () => (run.view(LIN)?.myParts ?? []).map(({ key, standsFor }) => [key, standsFor])
  expect(mine()).toEqual([
    ['legal', OKAFOR],
    ['finance', OKAFOR],
    ['office', undefined],
  ])
  expect(run.view(LIN)?.myParts?.[0]?.allowedOutcomes).toEqual(['approve', 'send_back'])
  expect(why(run.decide(LIN, undefined))).toMatch(/legal and finance and office; name the part/)
  expect(run.decide(LIN, 'legal')).toHaveProperty('operation')
  expect(run.last()).toMatchObject({
    actor: LIN,
    payload: { part: 'legal', standsFor: OKAFOR, approvedParts: ['legal'] },
  })
  expect(timeline([run.last()])).toMatchObject([{ actor: LIN, standsFor: OKAFOR, part: 'legal' }])
  expect(run.decide(LIN, 'office')).toHaveProperty('operation')
  expect(run.last().payload).not.toHaveProperty('standsFor')
  expect(mine()).toEqual([['finance', OKAFOR]])
  // One part is left, so a client that names none means that one.
  expect(why(run.decide(OKAFOR, 'legal'))).toMatch(/has already decided/)
})

test('#318 AS-7 AS-8 WF-6 a person counts once in a part, whoever decides for them', () => {
  const run = at()
  expect(run.decide(LIN, 'finance')).toHaveProperty('operation')
  const { payload } = run.last()
  expect([payload.standsFor, payload.approvedParts]).toEqual([OKAFOR, undefined])
  expect(why(run.decide(LIN, 'finance'))).toMatch(/already decided/)
  expect(why(run.decide(OKAFOR, 'finance'))).toMatch(/already decided/)
  const parts = () =>
    run.view(DANA)?.tracker[1]?.parts?.map(({ key, state, pending }) => [key, state, pending])
  expect(parts()?.[1]).toEqual(['finance', 'waiting', [DANA]])
  expect(run.decide(DANA, 'finance')).toHaveProperty('operation')
  expect(parts()?.[1]?.[1]).toBe('approved')
  // The undo gives both of them their place in the part back.
  const seq = run.log().findLast(({ actor }) => actor === LIN)?.seq
  const undone = run.act(LIN, 'event.undone@1', { eventId: seq, reason: 'Too early' })
  expect(undone).toHaveProperty('operation')
  expect(parts()?.[1]).toEqual(['finance', 'waiting', [OKAFOR]])
  expect(run.decide(OKAFOR, 'finance')).toHaveProperty('operation')
})

test('#318 SE-2 AS-8 WF-6 the emails name the parts of each person, their own and the ones they stand in for', () => {
  const run = world(PARTS, { away: 'before', grants: [decides(LIN)] })
  const sent = run.log().findLast(({ type }) => type === 'instance.submitted@1')
  const outbox = sent?.payload.outbox as readonly { payload: Record<string, unknown> }[]
  const said = outbox.map(({ payload }) => [
    payload.to,
    partsIn(payload),
    payload.standsFor ?? payload.standIn,
  ])
  expect(said).toEqual([
    [OKAFOR, ['legal', 'finance'], LIN],
    [LIN, ['legal', 'finance'], OKAFOR],
    [DANA, ['finance'], undefined],
    [LIN, ['office'], undefined],
  ])
  // The product tells Lin both things too, because each one is a decision of its own.
  if (sent === undefined) throw new Error('nothing was sent')
  const told = notificationsOf(sent, { starterOf: () => SAM, instanceAt: () => undefined })
  expect(told.map(({ to, parts, standsFor }) => [to, parts, standsFor])).toEqual([
    [OKAFOR, ['legal', 'finance'], undefined],
    [LIN, ['legal', 'finance'], OKAFOR],
    [DANA, ['finance'], undefined],
    [LIN, ['office'], undefined],
  ])
})

test('#318 AG-4 AS-8 WF-6 the agent of a stand-in prepares for one part, and the record names all three', () => {
  const run = at()
  expect(why(run.prepare(LIN, LINS))).toMatch(/name the part/)
  const legal = idOf(run.prepare(LIN, LINS, { part: 'legal' }))
  expect(run.last()).toMatchObject({
    actor: LIN,
    via: LINS.id,
    payload: { part: 'legal', forPerson: LIN, standsFor: OKAFOR },
  })
  const office = idOf(run.prepare(LIN, LINS, { part: 'office' }))
  expect(run.last().payload).not.toHaveProperty('standsFor')
  expect(run.view(LIN)?.prepared).toMatchObject([
    { id: office, part: 'office' },
    { id: legal, part: 'legal', standsFor: OKAFOR },
  ])
  // The agent of the one who is away has its own person and no other.
  expect(run.view(OKAFOR)?.prepared).toBeUndefined()
  expect(run.prepare(OKAFOR, OKAFORS, { part: 'finance' })).toHaveProperty('operation')
  const comment = 'Within the limit'
  const decided = run.decide(LIN, 'legal', { comment, prepared: { id: legal } })
  expect(decided).toHaveProperty('operation')
  expect(timeline([run.last()])).toMatchObject([
    { actor: LIN, standsFor: OKAFOR, part: 'legal', prepared: { id: legal, changed: false } },
  ])
  expect(instanceOf(run.log(), ID)?.currentStep).toBe('advisor')
})

test('#318 AG-4 AS-8 WF-6 with the period ends what was prepared in the place of somebody, and what is for the part of the person stays', () => {
  const run = at()
  const legal = idOf(run.prepare(LIN, LINS, { part: 'legal' }))
  const office = idOf(run.prepare(LIN, LINS, { part: 'office' }))
  run.now += 30 * DAY
  expect(run.view(LIN)?.prepared?.map(({ id }) => id)).toEqual([office])
  expect(run.decide(LIN, 'legal', { prepared: { id: legal } })).toMatchObject({ status: 403 })
  expect(run.prepare(LIN, LINS, { part: 'legal' })).toMatchObject({ status: 403 })
  expect(run.decide(LIN, 'office', { prepared: { id: office } })).toHaveProperty('operation')
})

test('#318 I8 FM-3 WF-6 a stand-in reads the fields of the part that they decide for, before and after it', () => {
  const form = formOf({
    fields: [
      { key: 'summary', control: 'text' },
      { key: 'note', control: 'text', default: 'for finance' },
    ],
    parts: [
      { key: 'legal', targets: [{ user: OKAFOR }], fields: ['summary'] },
      { key: 'finance', targets: [{ user: DANA }] },
    ],
  })
  const run = world(form)
  const shown = () => run.view(LIN)?.fields.map(({ key }) => key)
  expect(shown()).toEqual(['summary'])
  expect(run.view(DANA)?.fields.map(({ key }) => key)).toEqual(['summary', 'note'])
  expect(run.decide(LIN, 'legal')).toHaveProperty('operation')
  run.now += 30 * DAY
  expect(run.view(LIN)?.canDecide).toBe(false)
  expect(shown()).toEqual(['summary'])
})

test('#318 WF-3 AS-8 WF-6 a stand-in returns a request for one part, and the event names both', () => {
  const run = at()
  const back = { to: 'request', comment: 'Which contract?' }
  expect(why(run.act(LIN, 'step.sent-back@1', back))).toMatch(/name the part/)
  expect(run.act(LIN, 'step.sent-back@1', { ...back, part: 'finance' })).toHaveProperty('operation')
  expect(run.last()).toMatchObject({
    actor: LIN,
    payload: { from: 'advisor', part: 'finance', standsFor: OKAFOR },
  })
})

test('#318 AS-7 AS-8 WF-5 an owner cannot give a part to somebody who decided there for another person', () => {
  const run = at()
  expect(run.decide(LIN, 'finance')).toHaveProperty('operation')
  const instance = instanceOf(run.log(), ID)
  if (instance === undefined) throw new Error('no instance')
  const context = {
    flow: SLUG,
    grants: [{ principal: SAM, scopes: ['task.reassign'], resource: `flow:${SLUG}` }],
  }
  const deps = { clock: () => run.now, ids: () => 'give' }
  const version = instance.version ?? 0
  const give = (to: string, part: string) =>
    reassign(instance, SAM, to, 'Too much work', version, context, deps, undefined, part)
  expect(give(LIN, 'finance').reason).toMatch(/user:lin already decided there/)
  expect(give(SAM, 'finance').accepted).toBe(true)
})
