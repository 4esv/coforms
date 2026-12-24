import { expect, test } from 'vitest'
import {
  changeNotificationChoices,
  kindOfMessage,
  notificationChoices,
  notificationsOf,
} from '../engine/notifications.js'
import type { Event } from '../engine/operation.js'

// VT-11, I3, I4, I14, ADR 0027: whom an event tells what.

const context = {
  starterOf: (id: string) => (id === 'one' ? 'sam' : undefined),
  instanceAt: (seq: number) => (seq === 7 ? 'one' : undefined),
}
const event = (type: string, payload: object, actor = 'ana'): Event => ({
  seq: 9,
  operationId: 'op',
  type,
  at: 0,
  actor,
  payload: { instanceId: 'one', ...payload },
})
const message = (operation: string, to: string, more: object = {}) => ({
  operation,
  target: 'email',
  payload: { to, step: 'review', ...more },
})
const told = (one: Event) =>
  notificationsOf(one, context).map(({ id, to, kind, comment }) => [id, to, kind, comment])

test('VT-11 each message to a person is one notification with the id of its outbox row', () => {
  const outbox = [message('send-assignment', 'lee'), message('send-assignment', 'lee')]
  expect(told(event('instance.submitted@1', { outbox }, 'sam'))).toEqual([
    ['op:0', 'lee', 'assigned', undefined],
  ])
  expect(kindOfMessage('send-assignment', 'task.reassigned@1')).toBe('reassigned')
  // A call to a connector concerns no person, whatever its name.
  expect(told(event('step.completed@1', { outbox: [message('toString', 'lee')] }, 'sam'))).toEqual(
    []
  )
})

// Not everyone reads the comment of an event, so the notification takes only what a message says (VT-3).
test('VT-11 a starter hears of the answers of others and of the end, once', () => {
  const done = { step: 'review', outcome: 'approve', done: true, comment: 'Fine' }
  expect(told(event('step.completed@1', done))).toEqual([
    ['op:starter', 'sam', 'completed', undefined],
  ])
  expect(told(event('step.completed@1', { ...done, done: undefined }))).toEqual([
    ['op:starter', 'sam', 'decided', undefined],
  ])
  // The message about the end is the notification of it, and there is one (SE-2).
  const ended = { ...done, outbox: [message('send-completed', 'sam', { comment: 'Fine' })] }
  expect(told(event('step.completed@1', ended))).toEqual([['op:0', 'sam', 'completed', 'Fine']])
  expect(told(event('step.completed@1', done, 'sam'))).toEqual([])
  const rejected = { ...done, outbox: [message('send-ended', 'sam', { comment: 'No' })] }
  expect(told(event('step.completed@1', rejected))).toEqual([['op:0', 'sam', 'decided', 'No']])
  expect(told(event('step.claimed@1', { step: 'review' }))).toEqual([])
})

test('S16 an undo names an event, and the notification names its request', () => {
  const undone: Event = {
    ...event('event.undone@1', {}),
    payload: { eventId: 7, outbox: [message('send-undone', 'lee')] },
  }
  expect(notificationsOf(undone, context)).toMatchObject([
    { to: 'lee', kind: 'closed', instanceId: 'one' },
  ])
})

test('I14 the choices of a person are a fold of their own events', () => {
  const deps = { clock: () => 0, ids: () => 'op' }
  const change = (actor: string, email: boolean, seq: number): Event => {
    const operation = changeNotificationChoices({ assigned: { inApp: true, email } }, actor, deps)
    return { ...operation, seq, operationId: `op-${seq}` }
  }
  const log = [change('ana', false, 1), change('lee', false, 2), change('lee', true, 3)]
  expect(log[0]).toMatchObject({ type: 'config.setting.changed@1', actor: 'ana' })
  expect(notificationChoices(log, 'ana').assigned.email).toBe(false)
  expect(notificationChoices(log, 'lee').assigned.email).toBe(true)
  expect(notificationChoices([], 'sam').completed).toEqual({ inApp: true, email: true })
})
