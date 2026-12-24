import { expect, test } from 'vitest'
import { readModel } from './model.js'
import { holds, shownFields, turnOf } from './preview.js'

// Issue #294, FM-2, FM-3, AS-1: the preview answers who gets a step and what
// they see there. It says "depends" where only the submission can tell.

const model = readModel({
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      fields: [
        { key: 'cost', control: 'money', required: true },
        { key: 'why', control: 'text' },
      ],
      editable: ['cost', 'why'],
      rules: [
        { when: { '<': [{ var: 'cost' }, 50] }, effect: 'hide', targets: ['why'] },
        { when: { '>': [{ var: 'cost' }, 500] }, effect: 'require', targets: ['why'] },
      ],
    },
    { key: 'review', targets: [{ team: 'finance' }], fields: [{ key: 'note', control: 'text' }] },
    { key: 'chair', targets: [{ 'manager-of': 'starter' }, { user: 'lee' }] },
  ],
})
const [request, review, chair] = model.steps
if (request === undefined || review === undefined || chair === undefined) throw new Error('steps')
const members = new Map([['team:finance', ['ada']]])

test('#294 AS-1 a person gets a step by name or by team, and a manager only the submission knows', () => {
  expect(turnOf(review, 'ada', members, false)).toBe('yes')
  expect(turnOf(review, 'lee', members, false)).toBe('no')
  expect(turnOf(chair, 'lee', members, false)).toBe('yes')
  expect(turnOf(chair, 'ada', members, false)).toBe('maybe')
  expect(turnOf(request, 'ada', members, true)).toBe('yes')
})

test('#294 FM-2 FM-3 the rules follow the answers', () => {
  const at = (cost: number) => shownFields(request, new Map([['cost', cost]]), true)
  expect(at(10).visible).toEqual(['cost'])
  expect(at(100)).toEqual({
    visible: ['cost', 'why'],
    editable: ['cost', 'why'],
    required: ['cost'],
  })
  expect(at(900).required).toEqual(['cost', 'why'])
  expect(shownFields(request, new Map(), false).editable, 'a reader changes nothing').toEqual([])
  expect(holds({ kind: 'json', text: '{}' }, new Map()), 'only the engine reads it').toBeUndefined()
})
