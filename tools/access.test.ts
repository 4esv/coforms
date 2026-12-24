import { expect, test } from 'vitest'
import { accessOf, ownedBy } from '../engine/access.js'
import type { Grant } from '../engine/authorize.js'
import { parse } from '../engine/definition.js'

// AC-1, AC-4, AS-1, I6: where each right of a person comes from.

const definition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }] },
      {
        key: 'review',
        targets: [{ team: 'buyers' }, { user: 'cy' }],
        outcomes: ['approve', 'send_back'],
        outcomeLabels: { send_back: 'Return for changes' },
      },
    ],
  })
)
const ann = { id: 'ann', groups: ['g1'], teams: ['buyers'] }
const grants: readonly Grant[] = [
  { principal: 'group:g1', scopes: ['instance.start', 'flow.read'], resource: 'flow:buy' },
  { principal: 'ann', scopes: ['flow.read'], resource: '*' },
  { principal: 'buyers', scopes: ['step.outcome:approve'], resource: 'flow:buy/step:review' },
  { principal: 'team:buyers', scopes: ['step.outcome:approve'], resource: 'flow:other' },
]

test('AC-1 every grant that gives a right is named, and none that does not', () => {
  const { abilities, steps } = accessOf(ann, 'buy', definition, grants)
  const right = (scope: string) => abilities.find((each) => each.scope === scope)
  expect(right('flow.read')?.sources).toEqual([
    { via: 'group', principal: 'g1', resource: 'flow:buy' },
    { via: 'person', principal: 'ann', resource: '*' },
  ])
  expect(right('flow.build')).toMatchObject({ allowed: false, sources: [] })
  expect(steps.map(({ key, label, assigned }) => [key, label, assigned])).toEqual([
    ['request', 'Request', 'depends'],
    ['review', 'Review', 'yes'],
  ])
  expect(steps[1]?.outcomes).toEqual([
    {
      outcome: 'approve',
      label: 'Approve',
      allowed: true,
      sources: [{ via: 'team', principal: 'buyers', resource: 'flow:buy/step:review' }],
    },
    { outcome: 'send_back', label: 'Return for changes', allowed: false, sources: [] },
  ])
  const nobody = accessOf({ id: 'dee', groups: [], teams: [] }, 'buy', undefined, [])
  expect(nobody.abilities.every((each) => !each.allowed)).toBe(true)
  expect(nobody.steps).toEqual([])
})

test('ID-5 a form that only one person takes care of says so', () => {
  const care = (principal: string, resource: string): Grant => ({
    principal,
    scopes: ['task.reassign'],
    resource,
  })
  const all = [care('ann', 'flow:a'), care('ann', 'flow:b'), care('bo', 'flow:b')]
  expect(ownedBy('ann', all, ['a', 'b', 'c'])).toEqual([
    { slug: 'a', alone: true },
    { slug: 'b', alone: false },
  ])
  // A right over everything makes nobody the owner of a form.
  expect(ownedBy('eve', [care('eve', '*')], ['a'])).toEqual([])
})
