import { expect, test } from 'vitest'
import type { Grant } from '../engine/authorize.js'
import type { BoardInstance } from '../engine/board.js'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { type InboxRequest, inboxOffer, inboxPlaces } from '../engine/inbox.js'
import { roleLabel } from '../server/session.js'

// VT-1, AS-2, AS-7, AC-4, FM-2, I8: which tab holds a request, and what the
// list may offer on it.

const definition: FlowDefinition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'total', control: 'money', required: true },
          { key: 'reason', control: 'text' },
        ],
      },
      {
        key: 'review',
        targets: [{ team: 'buyers' }],
        outcomes: ['approve', 'send_back'],
        fields: [
          { key: 'total', control: 'money', required: true },
          { key: 'code', control: 'text' },
        ],
        editable: ['code'],
        rules: [{ when: { '>': [{ var: 'total' }, 100] }, effect: 'require', targets: ['code'] }],
      },
      {
        key: 'board',
        targets: [{ team: 'board' }],
        outcomes: ['approve', 'send_back'],
        completion: 'all',
      },
    ],
  })
)
const at = (step: string, more: Partial<BoardInstance> = {}, pending = false): InboxRequest => ({
  definition,
  pending,
  instance: {
    instanceId: 'i',
    flow: 'buy',
    definitionVersion: 'v',
    connectorCalls: [],
    starter: 'sam',
    submitted: true,
    currentStep: step,
    assignees: [
      { step: 'request', target: { starter: 'starter' }, members: ['sam'] },
      { step: 'review', target: { team: 'buyers' }, members: ['ann', 'bo'] },
      { step: 'board', target: { team: 'board' }, members: ['ann', 'cy'] },
    ],
    ...more,
  },
})
const places = (person: string, request: InboxRequest) => [...inboxPlaces(person, request)]

test('VT-1 AS-2 each tab holds what its name says', () => {
  expect(places('ann', at('review'))).toEqual(['assigned', 'available'])
  expect(places('ann', at('review', { holder: 'ann' }))).toEqual(['assigned'])
  expect(places('bo', at('review', { holder: 'ann' }))).toEqual([])
  expect(places('sam', at('review'))).toEqual(['started'])
  const back = at('request', { submitted: false, revisions: { request: 2 } })
  expect(places('sam', back)).toEqual(['started', 'returned', 'assigned'])
  expect(places('sam', at('request', { submitted: false }))).toEqual(['started'])
  expect(places('ann', at('board', {}, true))).toEqual(['assigned'])
  expect(places('ann', at('board')), 'who decided waits for nothing').toEqual([])
  expect(places('ann', at('review', { withdrawal: 'withdrawn' }))).toEqual([])
  expect(places('sam', at('review', { done: true }))).toEqual([])
})

const grants: readonly Grant[] = [
  { principal: 'ann', scopes: ['step.outcome:approve'], resource: 'flow:buy/step:review' },
]
const offer = (person: string, request: InboxRequest, values = {}) =>
  inboxOffer(person, request, { grants, values })

test('AC-4 FM-2 the list offers only what the engine would take', () => {
  expect(offer('ann', at('review'), { total: 50 })).toEqual({
    allowedOutcomes: ['approve'],
    canClaim: true,
    needsAnswers: false,
  })
  expect(offer('ann', at('review'), { total: 500 }).needsAnswers).toBe(true)
  expect(offer('ann', at('review'), { total: 500, code: '7' }).needsAnswers).toBe(false)
  // What an earlier step left out is not for this person to fill in, but a rule without its value is no answer.
  expect(offer('ann', at('review'), {}).needsAnswers).toBe(true)
  expect(offer('ann', at('review', { holder: 'ann' }), { total: 1 }).canClaim).toBe(false)
  expect(offer('sam', at('review'), { total: 1 })).toEqual({
    allowedOutcomes: [],
    canClaim: false,
    needsAnswers: false,
  })
  const back = at('request', { submitted: false, revisions: { request: 2 } })
  expect(offer('sam', back, {}).needsAnswers).toBe(true)
  expect(offer('sam', back, { total: 3 }).needsAnswers).toBe(false)
})

test('A4 a role is a word for the widest right of a person', () => {
  const role = (...given: (readonly [string, string, string])[]) =>
    roleLabel(
      given.map(([principal, scope, resource]) => ({ principal, scopes: [scope], resource }))
    )
  expect(role()).toBe('Member')
  expect(role(['group:all', 'instance.start', 'flow:a'])).toBe('Member')
  expect(
    role(['group:all', 'instance.start', 'flow:a'], ['group:all', 'step.outcome:accept', 'flow:a'])
  ).toBe('Member')
  expect(role(['x', 'instance.start', 'flow:a'], ['x', 'step.outcome:approve', 'flow:a'])).toBe(
    'Approver'
  )
  expect(role(['x', 'instance.read', 'flow:*'])).toBe('Auditor')
  expect(role(['x', 'flow.edit', 'flow:a'])).toBe('Form owner')
  expect(role(['x', 'org.grants', 'org'])).toBe('Administrator')
})
