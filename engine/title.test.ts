import { expect, test } from 'vitest'
import type { Grant } from './authorize.js'
import { MAX_TITLE, readTitle, renameFlow } from './flow.js'

// #220, DF-5, D2, I14: a title changes with flow.edit, and the operation names who did it.

const deps = { clock: () => 7, ids: () => 'op-1' }
const holding = (...scopes: string[]): readonly Grant[] => [
  { principal: 'user:priya', scopes, resource: 'flow:trip' },
]

test('#220 a holder of flow.edit or flow.build renames a form, and nobody else does', () => {
  for (const scope of ['flow.edit', 'flow.build']) {
    const operation = renameFlow('trip', ' Class  trip ', deps, 'user:priya', holding(scope))
    expect(operation).toMatchObject({
      type: 'config.flow.title@1',
      actor: 'user:priya',
      payload: { flow: 'trip', title: 'Class trip' },
    })
  }
  const rename = (flow: string, grants: readonly Grant[]) => () =>
    renameFlow(flow, 'Class trip', deps, 'user:priya', grants)
  expect(rename('trip', holding('flow.publish', 'instance.read'))).toThrow('flow.edit')
  expect(rename('other', holding('flow.edit'))).toThrow('flow.edit')
})

test('#220 a title is one line with something in it', () => {
  expect(readTitle('Travel\n request')).toBe('Travel request')
  for (const wrong of ['', '  ', 7, undefined, 'x'.repeat(MAX_TITLE + 1)]) {
    expect(readTitle(wrong)).toBeUndefined()
  }
})
