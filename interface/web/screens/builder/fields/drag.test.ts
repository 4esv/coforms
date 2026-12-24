import { expect, test } from 'vitest'
import { gapAt } from './drag.js'

const slot = (kind: 'section' | 'field', key: string, section: string, top: number) => ({
  kind,
  key,
  section,
  top,
  bottom: top + 20,
})
const ROWS = [
  slot('section', 'one', 'one', 0),
  slot('field', 'a', 'one', 20),
  slot('field', 'b', 'one', 40),
  slot('section', 'two', 'two', 60),
  slot('field', 'c', 'two', 80),
]

test('A5 a field goes to the nearest gap of a section', () => {
  expect(gapAt(ROWS, 12, false)?.spot).toEqual({ section: 'one', before: 'a' })
  expect(gapAt(ROWS, 35, false)?.spot).toEqual({ section: 'one', before: 'b' })
  expect(gapAt(ROWS, 65, false)?.spot).toEqual({ section: 'one', before: undefined })
  expect(gapAt(ROWS, 75, false)?.spot).toEqual({ section: 'two', before: 'c' })
  expect(gapAt(ROWS, 300, false)).toEqual({ spot: { section: 'two', before: undefined }, y: 100 })
  expect(gapAt([], 10, false)).toBeUndefined()
})

test('A5 a section goes before a section or to the end', () => {
  expect(gapAt(ROWS, 5, true)?.spot).toEqual({ section: '', before: 'one' })
  expect(gapAt(ROWS, 50, true)?.spot).toEqual({ section: '', before: 'two' })
  expect(gapAt(ROWS, 90, true)?.spot).toEqual({ section: '' })
})
