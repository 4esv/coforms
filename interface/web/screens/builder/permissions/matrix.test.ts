import { describe, expect, it } from 'vitest'
import { readModel, writeDefinition } from '../../../../app/builder/model.js'
import { accessOf, fieldRows, setAccess } from './matrix.js'

const model = () =>
  readModel({
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'amount', control: 'money' },
          { key: 'reason', control: 'text' },
          { key: 'note', control: 'static' },
        ],
        editable: ['amount', 'reason'],
      },
      {
        key: 'review',
        targets: [{ team: 'finance' }],
        fields: [
          { key: 'amount', control: 'money' },
          { key: 'code', control: 'text' },
        ],
        editable: ['code'],
        outcomes: ['approve'],
      },
      { key: 'board', targets: [{ team: 'board' }], outcomes: ['approve'], completion: 'all' },
    ],
  })
const at = (held: ReturnType<typeof model>, step: string, key: string) =>
  accessOf(held.steps.find((entry) => entry.key === step) as never, key)

describe('fields against steps', () => {
  it('lists each field once, under the step that asks it, without text to read', () => {
    expect(fieldRows(model()).map((row) => [row.key, row.step])).toEqual([
      ['amount', 'request'],
      ['reason', 'request'],
      ['code', 'review'],
    ])
  })

  it('reads what a step does', () => {
    const held = model()
    expect(at(held, 'request', 'amount')).toBe('edit')
    expect(at(held, 'review', 'amount')).toBe('view')
    expect(at(held, 'review', 'reason')).toBe('hidden')
    expect(at(held, 'board', 'amount')).toBe('hidden')
  })

  it.each([
    ['review', 'reason', 'view'],
    ['review', 'reason', 'edit'],
    ['review', 'amount', 'edit'],
    ['review', 'amount', 'hidden'],
    ['review', 'code', 'view'],
    ['request', 'reason', 'view'],
    ['board', 'amount', 'view'],
  ] as const)('sets %s, %s to %s and changes nothing else', (step, key, access) => {
    const held = model()
    const before = fieldRows(held).flatMap((row) =>
      held.steps.map((entry) => [entry.key, row.key, accessOf(entry, row.key)])
    )
    setAccess(held, step, key, access)
    // What it says after a save and a read is what was chosen.
    const again = readModel(writeDefinition(held))
    expect(at(again, step, key)).toBe(access)
    const after = fieldRows(held).flatMap((row) =>
      again.steps.map((entry) => [entry.key, row.key, accessOf(entry, row.key)])
    )
    const changed = after.filter(
      (cell, index) => cell[2] !== before[index]?.[2] && !(cell[0] === step && cell[1] === key)
    )
    expect(changed).toEqual([])
  })

  it('lets nobody change an answer where several people decide', () => {
    const held = model()
    setAccess(held, 'board', 'amount', 'edit')
    expect(at(held, 'board', 'amount')).toBe('hidden')
  })
})
