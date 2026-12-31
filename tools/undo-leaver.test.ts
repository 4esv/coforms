import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { publishedByHash } from '../engine/flow.js'
import {
  applyingParts,
  currentRound,
  deciderOf,
  isMet,
  pendingOf,
  roundOfPart,
} from '../engine/group.js'
import { instanceOf } from '../engine/instances.js'
import { deprovisionedOf } from '../engine/membership.js'
import { outboxOfEvent } from '../engine/outbox.js'
import { UNROUTABLE_ALERT, UNROUTABLE_QUEUE } from '../engine/routing.js'
import { trackerOf } from '../engine/tracker.js'
import { UNDOABLE_TYPES, undoneSeqs } from '../engine/undo.js'
import type { IntentResult } from '../server/intents.js'
import { DANA, decides, formOf, ID, LIN, OKAFOR, SAM, SLUG, world } from './standInWorld.js'

// Issue #293, AS-7, ID-5, I10, WF-5, ADR 0017: an undo opens a step again, and
// people left in the meantime. Nobody waits for a person who is gone, and a
// step that nobody can decide on is Unroutable and says so to the owner.

const OWNS = { principal: DANA, scopes: ['task.reassign'], resource: `flow:${SLUG}` }
const KIM = 'user:kim'

function committee(people: readonly string[], completion: 'all' | { count: number } = 'all') {
  const targets = people.map((user) => ({ user }))
  const grants = [OWNS, decides(LIN), decides(KIM)]
  return world(formOf({ targets, completion }), { away: false, grants })
}
type World = ReturnType<typeof committee>

const done = (result: IntentResult): void => expect(result).toHaveProperty('operation')
const row = (run: World) => {
  const instance = instanceOf(run.log(), ID)
  const published = publishedByHash(run.log(), instance?.definitionVersion ?? '')
  if (instance === undefined || published === undefined) throw new Error('no instance')
  return trackerOf(instance, published.definition, run.log())[1]
}
const queue = (run: World) => instanceOf(run.log(), ID)?.queue
const alerts = (run: World) =>
  outboxOfEvent(run.last())
    .filter(({ operation }) => operation === UNROUTABLE_ALERT)
    .map(({ payload }) => payload.to)
const undo = (run: World, actor: string, seq: number) =>
  run.act(actor, 'event.undone@1', { eventId: seq, reason: 'Too early' })
const give = (run: World, to: string, part?: string) =>
  run.act(DANA, 'task.reassigned@1', { to, reason: 'Somebody has to', part })

function valid(run: World): void {
  const { type, payload } = run.last()
  const path = join(import.meta.dirname, '..', 'schemas', 'events', `${type}.json`)
  const check = new Ajv2020({ logger: false }).compile(JSON.parse(readFileSync(path, 'utf8')))
  expect(check(payload), JSON.stringify(check.errors)).toBe(true)
}

test('#293 ID-5 a request that comes back from a withdrawal waits for nobody who left meanwhile', () => {
  const run = committee([OKAFOR, LIN, KIM])
  done(run.decide(OKAFOR, undefined))
  done(run.act(SAM, 'instance.withdrawn@1', { reason: 'Not needed' }))
  run.gone(LIN)
  done(run.act(SAM, 'instance.undone@1', {}))
  valid(run)
  expect(run.last().payload).toMatchObject({ left: [LIN] })
  expect(row(run)).toMatchObject({ required: 2, pending: [KIM] })
  expect(queue(run)).toBeUndefined()
  done(run.decide(KIM, undefined))
  expect(instanceOf(run.log(), ID)?.done).toBe(true)
})

test('#293 I10 the last one who had to decide left meanwhile, so the owner hears it and adds somebody', () => {
  const run = committee([OKAFOR, LIN])
  done(run.decide(OKAFOR, undefined))
  done(run.act(SAM, 'instance.withdrawn@1', { reason: 'Not needed' }))
  run.gone(LIN)
  done(run.act(SAM, 'instance.undone@1', {}))
  valid(run)
  expect([queue(run), row(run)?.pending]).toEqual([UNROUTABLE_QUEUE, []])
  expect(alerts(run)).toEqual([DANA])
  done(give(run, KIM))
  expect([queue(run), row(run)?.pending]).toEqual([undefined, [KIM]])
  done(run.decide(KIM, undefined))
  expect(instanceOf(run.log(), ID)?.done).toBe(true)
})

test('#293 I10 the undo of a step that closed because somebody left does not leave it without anybody', () => {
  const run = committee([OKAFOR, LIN])
  done(run.decide(OKAFOR, undefined))
  run.gone(LIN)
  expect(instanceOf(run.log(), ID)?.done).toBe(true)
  const closing = run.log().findLast(({ type }) => type === 'step.completed@1')?.seq ?? 0
  done(undo(run, DANA, closing))
  valid(run)
  expect([queue(run), row(run)?.pending]).toEqual([UNROUTABLE_QUEUE, []])
  expect(alerts(run)).toEqual([DANA])
})

test('#293 I10 the undo of a decision whose author left counts the people again', () => {
  const run = committee([OKAFOR, LIN, KIM], { count: 2 })
  done(run.decide(OKAFOR, undefined))
  const { seq } = run.last()
  run.gone(OKAFOR)
  run.gone(LIN)
  expect(queue(run)).toBeUndefined()
  done(undo(run, DANA, seq))
  expect([queue(run), row(run)?.pending]).toEqual([UNROUTABLE_QUEUE, [KIM]])
  expect(alerts(run)).toEqual([DANA])
})

test('#293 ID-5 the undo of a rejection waits for nobody who left meanwhile', () => {
  const run = committee([DANA, LIN, KIM])
  const rejects = { outcome: 'send_back' }
  expect(run.decide(DANA, undefined, rejects)).toHaveProperty('error')
  done(run.act(DANA, 'step.sent-back@1', { to: 'request', comment: 'Which year?' }))
  const { seq } = run.last()
  run.gone(LIN)
  done(undo(run, DANA, seq))
  expect(row(run)?.pending).toEqual([DANA, KIM])
  expect(alerts(run)).toEqual([])
})

test('#293 WF-6 I10 with parts, each one waits for its own people who are still there', () => {
  const form = formOf({
    parts: [
      { key: 'legal', targets: [{ user: OKAFOR }, { user: LIN }], completion: 'all' },
      { key: 'finance', targets: [{ user: KIM }] },
      { key: 'office', targets: [{ user: DANA }], completion: 'all' },
    ],
  })
  const run = world(form, { away: false, grants: [OWNS, decides(LIN), decides(KIM)] })
  done(run.decide(DANA, 'office'))
  done(run.decide(OKAFOR, 'legal'))
  done(run.act(SAM, 'instance.withdrawn@1', { reason: 'Not needed' }))
  run.gone(KIM)
  done(run.act(SAM, 'instance.undone@1', {}))
  expect(queue(run)).toBe(UNROUTABLE_QUEUE)
  expect(outboxOfEvent(run.last())[0]?.payload).toMatchObject({ to: DANA, parts: ['finance'] })
  done(give(run, DANA, 'finance'))
  expect(queue(run)).toBeUndefined()
  done(run.decide(DANA, 'finance'))
  // The last of legal leaves, and the step completes; its undo leaves nobody to ask.
  run.gone(LIN)
  const closing = run.log().findLast(({ type }) => type === 'step.completed@1')?.seq ?? 0
  done(undo(run, DANA, closing))
  expect(queue(run)).toBe(UNROUTABLE_QUEUE)
  // The owner can add a person, and need not name a part: none of them waits.
  done(give(run, DANA))
  expect([queue(run), row(run)?.pending]).toEqual([undefined, [DANA]])
  done(run.decide(DANA, 'legal'))
  expect(instanceOf(run.log(), ID)?.done).toBe(true)
})

test('AS-2 ID-5 a task goes back to the pool when its holder left while the request was withdrawn', () => {
  const form = formOf({ targets: [{ user: OKAFOR }, { user: LIN }] })
  const run = world(form, { away: false, grants: [decides(LIN)] })
  done(run.claim(OKAFOR))
  done(run.act(SAM, 'instance.withdrawn@1', { reason: 'Not needed' }))
  run.gone(OKAFOR)
  done(run.act(SAM, 'instance.undone@1', {}))
  valid(run)
  expect(instanceOf(run.log(), ID)?.holder).toBeUndefined()
  done(run.claim(LIN))
})

test('ID-5 I10 WF-5 an owner cannot give a task to a person who left', () => {
  for (const completion of ['first', 'all']) {
    const form = formOf({ targets: [{ user: OKAFOR }], completion })
    const run = world(form, { away: false, grants: [OWNS] })
    run.gone(LIN)
    expect(give(run, LIN)).toEqual({
      status: 409,
      error: `step advisor: ${LIN} left the organization, so the task cannot go to them (ID-5)`,
    })
    done(give(run, KIM))
  }
})

test('#293 WF-6 AS-8 I10 random decisions, undos, withdrawals and departures keep one vote each, and nobody waits in silence', () => {
  let seed = 11
  const random = (below: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) * below)
  }
  const pick = <T>(from: readonly T[]): T => from[random(from.length)] as T
  const people = [OKAFOR, LIN, KIM, DANA]
  const seen = new Set<string>()
  for (let round = 0; round < 150; round += 1) {
    const ask = () => ({
      targets: people.slice(random(2), 2 + random(3)).map((user) => ({ user })),
      completion: pick(['all', { count: 1 }, { count: 2 }]),
    })
    const parts = random(3) === 0 ? [undefined] : ['legal', 'finance']
    const step = parts.length === 1 ? ask() : { parts: parts.map((key) => ({ key, ...ask() })) }
    // Okafor is away in two of three runs, and Lin stands in for them.
    const away = pick([true, false, 'before'] as const)
    const run = world(formOf(step), { away, grants: [OWNS, decides(LIN), decides(KIM)] })
    const trace = [JSON.stringify(step)]
    for (let turn = 0; turn < 14; turn += 1) {
      const [who, part] = [pick(people), pick(parts)]
      const action = pick([
        'decide',
        'decide',
        'decide',
        'undo',
        'withdraw',
        'back',
        'leave',
        'give',
      ])
      const gone = deprovisionedOf(run.log())
      if (action === 'leave') run.gone(who)
      else if (action === 'withdraw') run.act(SAM, 'instance.withdrawn@1', { reason: 'Later' })
      else if (action === 'back') run.act(SAM, 'instance.undone@1', {})
      else if (action === 'decide' && !gone.has(who)) run.decide(who, part)
      else if (action === 'give' && !gone.has(DANA)) give(run, who, part)
      else if (action === 'undo' && !gone.has(DANA)) {
        const undone = undoneSeqs(run.log())
        const last = run
          .log()
          .findLast(({ seq, type }) => UNDOABLE_TYPES.includes(type) && !undone.has(seq))
        if (last !== undefined) undo(run, DANA, last.seq)
      }
      trace.push(`${action} ${who} ${part}: ${run.last().type}`)
      seen.add(run.last().type)
      const instance = instanceOf(run.log(), ID)
      const open = instance === undefined ? undefined : currentRound(instance)
      if (instance === undefined || open === undefined) continue
      const what = trace.join('\n')
      const rounds =
        open.parts === undefined ? [open] : applyingParts(open).map((key) => roundOfPart(open, key))
      for (const { decisions, deciders } of rounds) {
        // One vote for each seat, and one for each person, whoever they vote for.
        expect(new Set(decisions.map(deciderOf)).size, what).toBe(decisions.length)
        expect(new Set(decisions.map(({ actor }) => actor)).size, what).toBe(decisions.length)
        const forOthers = decisions.filter(({ standsFor }) => standsFor !== undefined)
        expect(
          forOthers.filter(({ actor }) => deciders.includes(actor)),
          what
        ).toEqual([])
      }
      const waiting = pendingOf(open)
      const left = deprovisionedOf(run.log())
      expect(
        waiting.filter((person) => left.has(person)),
        what
      ).toEqual([])
      // Too few people, or nobody at all, is in the queue, and nothing else is.
      const possible = rounds.every(
        (own) =>
          isMet(own) ||
          (own.completion === 'all'
            ? pendingOf(own).length > 0
            : own.decisions.length + pendingOf(own).length >= own.completion.count)
      )
      expect(instance.queue === undefined, what).toBe(possible && waiting.length > 0)
    }
  }
  expect([...seen]).toEqual(
    expect.arrayContaining(['step.decided@1', 'step.completed@1', 'instance.undone@1'])
  )
  expect([...seen]).toEqual(expect.arrayContaining(['event.undone@1', 'task.reassigned@1']))
}, 60_000)
