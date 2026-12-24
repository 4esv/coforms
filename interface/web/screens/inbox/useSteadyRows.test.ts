import { expect, test } from 'vitest'
import { steadyRows } from './useSteadyRows.js'

const rows = (...ids: string[]) => ids.map((id) => ({ id }))

test('RT-1 VT-1 an arrival is counted and does not move the list, and what is gone leaves', () => {
  const known = new Set(['a', 'b', 'c'])
  expect(steadyRows(rows('new', 'a', 'c'), known)).toEqual({ rows: rows('a', 'c'), fresh: 1 })
  expect(steadyRows(rows('a', 'b'), known)).toEqual({ rows: rows('a', 'b'), fresh: 0 })
})

test('RT-1 VT-1 an arrival shows at once when nothing else does', () => {
  expect(steadyRows(rows('new'), new Set(['a']))).toEqual({ rows: rows('new'), fresh: 0 })
})
