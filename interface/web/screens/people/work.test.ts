import { describe, expect, it } from 'vitest'
import type { Submission } from '../../../client/client.js'
import { leavingOf, parts } from './work.js'

const row = (id: string, holder: string | undefined, assignees: readonly string[]): Submission =>
  ({
    id,
    ...(holder === undefined ? {} : { holder: { id: holder, displayName: holder } }),
    assignees: assignees.map((name) => ({ id: name, displayName: name })),
    assigneeCount: assignees.length,
  }) as unknown as Submission

describe('the work of a person who leaves', () => {
  it('is told apart by who else can act', () => {
    const { alone, back, shared } = leavingOf('ana', [
      row('only-me', undefined, ['ana']),
      row('mine-alone', 'ana', ['ana']),
      row('mine-of-many', 'ana', ['ana', 'ben']),
      row('waits', undefined, ['ana', 'ben']),
    ])
    expect(alone.map((entry) => entry.id)).toEqual(['only-me', 'mine-alone'])
    expect(back.map((entry) => entry.id)).toEqual(['mine-of-many'])
    expect(shared.map((entry) => entry.id)).toEqual(['waits'])
  })

  it('goes in parts of a hundred', () => {
    expect(parts([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    expect(parts([])).toEqual([])
  })
})
