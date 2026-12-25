import { describe, expect, it, test } from 'vitest'
import type { Role } from '../../client/client.js'
import {
  administrators,
  answersOf,
  byArea,
  type Directory,
  everyUseOf,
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
  const by = (via: string, id: string, resource: string) => ({
    via,
    principal: { id, displayName: id },
    resource,
  })
  const asked = new Map(
    answersOf(
      {
        person: { id: 'p2', displayName: 'P2' },
        flow: { slug: 'travel', title: 'Travel' },
        abilities: [
          {
            scope: 'instance.start',
            label: 'Start a request',
            allowed: true,
            sources: [by('group', 'g1', 'flow:travel'), by('person', 'p2', 'flow:*')],
          },
          { scope: 'flow.edit', label: 'Edit the words of the form', allowed: false, sources: [] },
        ],
        steps: [
          {
            key: 'legal',
            label: 'Legal review',
            assigned: 'yes',
            outcomes: [
              {
                outcome: 'approve',
                label: 'Approve',
                allowed: true,
                sources: [by('team', 'legal-affairs', 'flow:travel/step:legal')],
              },
              { outcome: 'reject', label: 'Reject', allowed: false, sources: [] },
            ],
          },
          {
            key: 'finance',
            label: 'Finance',
            assigned: 'no',
            outcomes: [
              {
                outcome: 'approve',
                label: 'Approve',
                allowed: true,
                sources: [by('person', 'p2', 'flow:travel')],
              },
            ],
          },
        ],
      },
      directory
    ).map((entry) => [entry.key, entry])
  )

  it('says yes with the reason', () => {
    expect(asked.get('instance.start')).toMatchObject({
      allowed: true,
      reasons: ['Through the group Finance committee, on this form', 'Directly, on every form'],
    })
    expect(asked.get('legal:approve')).toMatchObject({
      label: 'Approve at Legal review',
      reasons: ['Through the team Legal affairs, on this step'],
    })
  })

  it('says no, also to a decision at a step of somebody else', () => {
    expect(asked.get('flow.edit')).toMatchObject({ allowed: false, reasons: [] })
    expect(asked.get('legal:reject')?.allowed).toBe(false)
    expect(asked.get('finance:approve')).toMatchObject({
      allowed: false,
      reasons: ['The step is not assigned to them'],
    })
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
      { slug: 'travel', title: 'Travel', step: 'legal', stepName: 'Legal', as: 'Assigned to' },
    ])
    expect(usesOf({ kind: 'group', id: 'g1' }, forms)[0]?.as).toBe('Escalated to')
    expect(usesOf({ kind: 'team', id: 'empty' }, forms)).toEqual([])
  })

  it('finds a team in one part of a step (#317, WF-6)', () => {
    const parts = [
      { key: 'legal', targets: [{ team: 'legal-affairs' }] },
      { key: 'it', targets: [{ user: 'p1' }], escalationTargets: [{ team: 'board' }] },
    ]
    const forms = [{ slug: 'buy', title: 'Buy', steps: [{ key: 'review', parts }] }]
    const how = (id: string) => usesOf({ kind: 'team', id }, forms).map(({ as }) => as)
    expect(how('legal-affairs')).toEqual(['Assigned to'])
    expect(how('board')).toEqual(['Escalated to'])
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

test('AC-1 a group is used in a form that it may submit, decide on or change, and not only where it has work', () => {
  const managers = { key: 'team:Managers', kind: 'team', id: 'Managers', name: 'Managers' } as const
  const forms = [
    {
      slug: 'travel',
      title: 'Travel',
      steps: [
        { key: 'request' },
        { key: 'manager', label: 'Manager approval', targets: [{ 'manager-of': 'starter' }] },
        { key: 'cost', label: 'Cost review', targets: [{ team: 'Managers' }] },
      ],
    },
    { slug: 'purchase', title: 'Purchase', steps: [{ key: 'request' }] },
    { slug: 'other', title: 'Other', steps: [{ key: 'request' }] },
  ]
  const grant = (scopes: readonly string[], resource: string) => ({
    principal: 'team:Managers',
    scopes,
    resource,
  })
  const uses = everyUseOf(managers, forms, [
    grant(['step.outcome:approve'], 'flow:travel/step:manager'),
    grant(['step.outcome:approve'], 'flow:travel/step:cost'),
    grant(['instance.start', 'flow.read'], 'flow:purchase'),
    { principal: 'group:g1', scopes: ['flow.build'], resource: 'flow:*' },
  ])
  expect(uses.map(({ title, stepName, as }) => [title, stepName, as])).toEqual([
    ['Travel', 'Cost review', 'Assigned to'],
    ['Travel', 'Manager approval', 'Decides'],
    ['Purchase', 'Whole form', 'Submits'],
  ])
  expect(everyUseOf(managers, forms, [grant(['flow.build'], 'flow:*')])).toHaveLength(4)
})
