import { afterEach, expect, it } from 'vitest'
import { formatOf } from './dates.js'
import { dueWords, exactTime, setDateFormat, shortDate } from './words.js'

afterEach(() => setDateFormat({}))

const late = Date.parse('2026-12-31T23:30:00Z')

it('writes a date in the order, the clock and the zone that a person chose', () => {
  setDateFormat(formatOf({ order: 'day', clock: '24', zone: 'Asia/Tokyo' }))
  expect(exactTime(late)).toBe('1 Jan 2027, 08:30')
  setDateFormat(formatOf({ order: 'month', clock: '12', zone: 'UTC' }))
  expect(exactTime(late).replace(/\s/g, ' ')).toBe('Dec 31, 2026, 11:30 PM')
})

it('counts days and years in the zone of the person', () => {
  setDateFormat(formatOf({ order: 'day', clock: '24', zone: 'Asia/Tokyo' }))
  // In Tokyo both are on 1 January.
  expect(shortDate(late, late + 3_600_000)).toMatch(/^0?8:30$/)
  expect(dueWords(late, late - 9 * 3_600_000).text).toBe('Due tomorrow')
  setDateFormat(formatOf({ order: 'day', clock: '24', zone: 'UTC' }))
  expect(dueWords(late, late - 9 * 3_600_000).text).toBe('Due today, 23:30')
})
