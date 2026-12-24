import { describe, expect, it } from 'vitest'
import type { Role } from '../../client/client.js'
import {
  administrators,
  answersFor,
  byArea,
  type Directory,
  grantsOf,
  heldRoles,
  joined,
  peopleOfTeam,
  placeWords,
  principalOf,
  reaches,
  rolesOfPerson,
  scopeWords,
  teamsOf,
  usesOf,
} from './access.js'

const directory: Directory = {
  people: [
    { id: 'p1', displayName: 'Ana Ruiz', email: 'ana@example.org' },
    { id: 'p2', displayName: 'Ben Okoro', email: 'ben@example.org' },
    { id: 'p3', displayName: 'Cleo Park', email: 'cleo@example.org' },
  ],
  groups: [
    {
      id: 'g1',
      name: 'Finance committee',
      members: [{ id: 'p2', displayName: 'Ben Okoro', email: 'ben@example.org' }],
    },
  ],
  teams: [
    { name: 'legal-affairs', members: ['p1', 'group:g1'] },
    { name: 'empty', members: [] },
  ],
}
const role = (key: string, scopes: readonly string[], holders: Role['holders']): Role => ({
  key,
  name: key,
  description: '',
  level: 'form',
  scopes,
  holders,
})
const holder = (id: string, type: string, resource: string, scopes: readonly string[]) => ({
  principal: { id, displayName: id, type },
  resource,
  scopes,
})
const builder = ['flow.build', 'flow.edit', 'instance.read']
const roles = [
  role('administrator', ['org.grants'], [holder('p1', 'user', 'org', ['org.grants'])]),
  role('builder', builder, [holder('p1', 'user', 'flow:*', [...builder, 'flow.grant'])]),
  role(
    'approver',
    ['step.outcome:approve'],
    [holder('legal-affairs', 'team', 'flow:travel/step:legal', ['step.outcome:approve'])]
  ),
  role(
    'starter',
    ['instance.start'],
    [holder('group:g1', 'group', 'flow:travel', ['instance.start'])]
  ),
  role('custom', [], [holder('p3', 'user', 'flow:travel', ['instance.cancel'])]),
]

describe('who a grant names', () => {
  it.each([
    ['p1', 'person', 'Ana Ruiz'],
    ['group:g1', 'group', 'Finance committee'],
    ['g1', 'group', 'Finance committee'],
    ['legal-affairs', 'team', 'Legal affairs'],
    ['team:legal-affairs', 'team', 'Legal affairs'],
    ['somebody', 'person', 'Unknown person'],
  ])('reads %s', (stored, kind, name) => {
    expect(principalOf(stored, directory)).toMatchObject({ kind, name })
  })

  it('finds the teams that hold a person through a group', () => {
    expect(teamsOf('p2', directory).map((team) => team.name)).toEqual(['legal-affairs'])
    expect(peopleOfTeam(directory.teams[0] as never, directory)).toEqual(['p1', 'p2'])
  })
})

describe('where a grant counts', () => {
  it.each([
    ['flow:travel', 'travel', undefined, true],
    ['flow:*', 'travel', 'legal', true],
    ['*', 'travel', 'legal', true],
    ['flow:travel/step:legal', 'travel', 'legal', true],
    ['flow:travel/step:legal', 'travel', undefined, false],
    ['flow:travel/step:legal', 'travel', 'budget', false],
    ['flow:other', 'travel', undefined, false],
    ['org', 'travel', undefined, false],
  ])('%s reaches %s %s: %s', (resource, slug, step, answer) => {
    expect(reaches(resource, slug, step)).toBe(answer)
  })

  it('says it in words', () => {
    const titleOf = () => 'Travel'
    expect(placeWords('org', titleOf)).toBe('The organization')
    expect(placeWords('flow:*', titleOf)).toBe('Every form')
    expect(placeWords('flow:travel/step:legal-check', titleOf)).toBe('Travel, Legal check')
  })
})

describe('the roles of a person', () => {
  const held = heldRoles(roles, directory)

  it('come directly, through a group and through a team', () => {
    expect(
      rolesOfPerson('p2', held, directory).map((entry) => [entry.role.key, entry.through?.name])
    ).toEqual([
      ['approver', 'Legal affairs'],
      ['starter', 'Finance committee'],
    ])
  })

  it('name what no role covers beside the role, once', () => {
    expect(held.find((entry) => entry.role.key === 'builder')?.also).toEqual(['flow.grant'])
  })

  it('stand once for each group that gives them at many places', () => {
    const at = (resource: string, through: string | undefined) =>
      ({
        role: roles[3],
        resource,
        also: [],
        through: through === undefined ? undefined : principalOf(through, directory),
      }) as never
    const rows = joined([
      at('flow:travel', 'group:g1'),
      at('flow:other', 'group:g1'),
      at('flow:a', undefined),
      at('flow:b', undefined),
    ])
    expect(rows.map((row) => [row.resource, row.more])).toEqual([
      ['flow:travel', ['flow:other']],
      ['flow:a', undefined],
      ['flow:b', undefined],
    ])
  })

  it('count the administrators', () => {
    expect([...administrators(held)]).toEqual(['person:p1'])
  })
})

describe('what a person can do on a form', () => {
  const steps = [{ key: 'legal', outcomes: ['approve', 'send_back'] }]
  const ask = (person: string) =>
    new Map(
      answersFor(person, 'travel', steps, grantsOf(roles), directory).map((entry) => [
        entry.key,
        entry,
      ])
    )

  it('says yes with the reason', () => {
    expect(ask('p2').get('submit')).toMatchObject({
      allowed: true,
      reasons: ['Through the group Finance committee, on this form'],
    })
    expect(ask('p2').get('legal:approve')?.reasons).toEqual([
      'Through the team Legal affairs, on this step',
    ])
    expect(ask('p1').get('edit')?.reasons).toEqual(['Directly, on every form'])
    expect(ask('p1').get('access')?.allowed).toBe(true)
  })

  it('says no with no reason', () => {
    expect(ask('p3').get('submit')).toMatchObject({ allowed: false, reasons: [] })
    expect(ask('p1').get('legal:send_back')?.allowed).toBe(false)
  })
})

describe('where forms use a team', () => {
  it('names the form, the step and how', () => {
    const forms = [
      {
        slug: 'travel',
        title: 'Travel',
        steps: [
          { key: 'legal', targets: [{ team: 'legal-affairs' }] },
          { key: 'final', targets: [{ user: 'p1' }], escalationTargets: [{ group: 'g1' }] },
        ],
      },
    ]
    expect(usesOf({ kind: 'team', id: 'legal-affairs' }, forms)).toEqual([
      { slug: 'travel', title: 'Travel', step: 'legal', as: 'Assigned to' },
    ])
    expect(usesOf({ kind: 'group', id: 'g1' }, forms)[0]?.as).toBe('Escalated to')
    expect(usesOf({ kind: 'team', id: 'empty' }, forms)).toEqual([])
  })
})

describe('scopes in words', () => {
  it('never shows a scope', () => {
    expect(scopeWords('step.outcome:send_back')).toBe(
      'Return for changes a request assigned to them'
    )
    expect(byArea(['org.teams', 'flow.edit', 'flow.build', 'instance.start'])).toEqual([
      { area: 'Requests', scopes: ['instance.start'] },
      { area: 'Forms', scopes: ['flow.edit', 'flow.build'] },
      { area: 'Organization', scopes: ['org.teams'] },
    ])
  })
})
