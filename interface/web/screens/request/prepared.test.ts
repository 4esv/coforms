import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { InstanceView, PreparedDecision } from '../../../client/client.js'
import { AllPrepared } from './Prepared.js'
import type { Decision } from './useDecision.js'

// S19, AG-4, A4, I16: the card of a prepared decision, as a page draws it. It
// names the agent and the person, says what it rests on, and holds no button
// that decides.

vi.mock('../../lib/session.js', () => ({
  useSession: () => ({ me: { id: 'lee', displayName: 'Lee Okafor' } }),
  usePeople: () => ({ people: [], nameOf: (id: string) => (id === 'ana' ? 'Ana Lima' : id) }),
}))
const device = vi.hoisted(() => ({ phone: false }))
vi.mock('../../ui/phone.js', () => ({ usePhone: () => device.phone }))
vi.mock('../../ui/status.js', () => ({ When: () => 'just now' }))

const one: PreparedDecision = {
  id: 'op-1',
  agent: { id: 'agent-1', name: 'Desk helper' },
  forPerson: 'lee',
  outcome: 'approve',
  comment: 'Within the limit of the program',
  values: { term: 'Fall' },
  because: [{ field: 'overload_credits' }, { text: 'The advisor agrees' }],
  at: 1,
  outdated: false,
}

const draw = (prepared: readonly PreparedDecision[], used?: string): string =>
  renderToStaticMarkup(
    createElement(AllPrepared, {
      view: { fields: [], names: {} } as unknown as InstanceView,
      decision: { prepared, used } as unknown as Decision,
      labelOf: (key: string) => key.replace('_', ' '),
      acting: false,
      onShow: () => undefined,
    })
  )

test('AG-4 the card says who prepared what for whom and what it rests on', () => {
  const card = draw([one])
  for (const words of [
    'Prepared by Desk helper',
    ', for you',
    'Proposes',
    'Approve',
    'Within the limit of the program',
    'Fall',
    'overload credits',
    'The advisor agrees',
    'Use this',
    'Set aside',
  ]) {
    expect(card).toContain(words)
  }
})

test('AG-4 AS-8 the card names the person who is away and whose decision it is', () => {
  expect(draw([{ ...one, standsFor: 'ana' }])).toContain('for you, in the place of Ana Lima')
})

test('I16 A4 nothing on the card is a button that decides', () => {
  expect(draw([one])).not.toContain('data-outcome=')
  expect(draw([one], 'op-1')).toContain('then choose Approve or another outcome')
})

test('AG-4 one that is out of date says what changed, and asks to be used on purpose', () => {
  const card = draw([{ ...one, outdated: true, changedFields: ['advisor_note'] }])
  expect(card).toContain('Out of date: advisor note changed since.')
  expect(card).toContain('Use anyway')
})

test('AG-4 what is for the reader stands first, and what is for a colleague offers nothing', () => {
  const other = { ...one, id: 'op-2', forPerson: 'ana' }
  expect(draw([other, one])).toContain('Show 1 more from agents')
  const card = draw([other])
  expect(card).toContain('for Ana Lima')
  expect(card).not.toContain('Use this')
  expect(card).not.toContain('Set aside')
})

test('AG-4 VT-1 on a phone the card is two lines until the reader asks, so the request keeps its room', () => {
  device.phone = true
  try {
    const card = draw([one])
    for (const words of [
      'Prepared by Desk helper',
      'Approve',
      ', with a comment',
      'Show',
      'Use this',
    ])
      expect(card).toContain(words)
    for (const words of ['Within the limit of the program', 'The advisor agrees', 'Set aside'])
      expect(card).not.toContain(words)
    // What changed since is no detail: it stands there at once.
    const old = draw([{ ...one, outdated: true, changedFields: ['advisor_note'] }])
    expect(old).toContain('Out of date: advisor note changed since.')
    // Nothing is folded away that has nothing in it.
    const { comment: _, ...bare } = one
    expect(draw([bare])).not.toContain('with a comment')
  } finally {
    device.phone = false
  }
})
