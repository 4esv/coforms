import { describe, expect, it } from 'vitest'
import { readModel } from '../../../../app/builder/model.js'
import { missingAccess, withTeams } from './access.js'

const model = readModel({
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], outcomes: ['submit'] },
    { key: 'manager', targets: [{ 'manager-of': 'starter' }], outcomes: ['approve'] },
    { key: 'buying', targets: [{ team: 'procurement' }], outcomes: ['approve'] },
    { key: 'second', targets: [{ 'manager-of': 'starter' }], outcomes: ['approve', 'reject'] },
  ],
})
const on = (step: string, principal: string, ...outcomes: string[]) => ({
  principal,
  resource: `flow:f/step:${step}`,
  scopes: outcomes.map((outcome) => `step.outcome:${outcome}`),
})

describe('the permissions that a draft lacks', () => {
  it('reads both spellings of a team', () => {
    const grants = withTeams(
      [on('manager', 'managers', 'approve'), on('buying', 'procurement', 'approve')],
      ['team:managers', 'team:procurement']
    )
    expect(missingAccess(model, grants, 'f', ['group:staff'], 'me')).toEqual([
      { step: 'second', target: 'team:managers', principal: 'team:managers', outcome: 'approve' },
      { step: 'second', target: 'team:managers', principal: 'team:managers', outcome: 'reject' },
    ])
  })

  it('gives a manager nobody knows yet the permission through who can submit', () => {
    const grants = [on('buying', 'team:procurement', 'approve')]
    const found = missingAccess(model, grants, 'f', ['group:staff'], 'me')
    expect(new Set(found.map((entry) => entry.principal))).toEqual(new Set(['group:staff']))
    expect(found.map((entry) => entry.step)).toEqual(['manager', 'second', 'second'])
  })
})
