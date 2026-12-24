import { describe, expect, it } from 'vitest'
import type { Directory } from '../../../data/access.js'
import { ABILITIES, type Ability, abilityAt, accessRows, gapsOf, scopesToTake } from './grants.js'

const directory: Directory = {
  people: [
    { id: 'p1', displayName: 'Ana Ruiz', email: '' },
    { id: 'p2', displayName: 'Ben Okoro', email: '' },
  ],
  groups: [],
  teams: [{ name: 'finance', members: ['p2'] }],
}
const grants = [
  { principal: 'p1', resource: 'flow:*', scopes: ['flow.build', 'instance.read'] },
  { principal: 'p1', resource: 'org', scopes: ['org.grants'] },
  { principal: 'p2', resource: 'flow:other', scopes: ['flow.build'] },
  { principal: 'p2', resource: 'flow:travel', scopes: ['flow.read', 'flow.build', 'flow.edit'] },
  { principal: 'team:finance', resource: 'flow:travel', scopes: ['instance.start', 'flow.read'] },
  { principal: 'finance', resource: 'flow:travel/step:budget', scopes: ['step.outcome:approve'] },
]
const ability = (key: string): Ability => ABILITIES.find((entry) => entry.key === key) as Ability

describe('who has access to a form', () => {
  const rows = accessRows('travel', grants, directory)
  const row = (name: string) => rows.find((entry) => entry.principal.name === name) as never

  it('joins the two ways to name a team and puts the form first', () => {
    expect(rows.map((entry) => entry.principal.name)).toEqual(['Ben Okoro', 'Finance', 'Ana Ruiz'])
    expect(rows.find((entry) => entry.principal.name === 'Finance')).toMatchObject({
      stored: ['team:finance', 'finance'],
    })
  })

  it('tells what the form gives from what every form gives', () => {
    expect(abilityAt(row('Ben Okoro'), ability('build'))).toBe('own')
    expect(abilityAt(row('Ana Ruiz'), ability('build'))).toBe('wide')
    expect(abilityAt(row('Ana Ruiz'), ability('access'))).toBe('wide')
    expect(abilityAt(row('Finance'), ability('build'))).toBeUndefined()
  })

  it('takes away only what nothing else needs', () => {
    expect(scopesToTake(row('Ben Okoro'), ability('build'))).toEqual(['flow.build'])
    // The team still decides at a step, so it keeps the sight of the form.
    expect(scopesToTake(row('Finance'), ability('submit'))).toEqual(['instance.start'])
  })

  it('finds who gets work and cannot decide', () => {
    const steps = [
      {
        key: 'budget',
        name: 'budget',
        verb: String,
        outcomes: ['approve'],
        targets: ['team:finance', 'user:p2'],
      },
      {
        key: 'final',
        name: 'final',
        verb: String,
        outcomes: ['approve'],
        targets: ['user:p1', 'manager-of:starter'],
      },
      { key: 'request', name: 'request', verb: String, outcomes: [], targets: ['user:p1'] },
    ]
    expect(
      gapsOf('travel', steps, grants, directory).map((gap) => [gap.principal.name, gap.step])
    ).toEqual([['Ana Ruiz', 'final']])
  })
})
