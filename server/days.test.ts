import { expect, test } from 'vitest'
import { dayOf, isZone, readDay, startOfDay } from './days.js'

const NEW_YORK = 'America/New_York'

test('a day starts at midnight of the zone, also when the clock changes', () => {
  const iso = (day: string, zone: string) =>
    new Date(startOfDay(readDay(day, 0, 'UTC') ?? 0, zone)).toISOString()
  expect(iso('2026-12-24', NEW_YORK)).toBe('2026-12-24T05:00:00.000Z')
  expect(iso('2026-07-04', NEW_YORK)).toBe('2026-07-04T04:00:00.000Z')
  expect(iso('2026-03-08', NEW_YORK)).toBe('2026-03-08T05:00:00.000Z')
  expect(iso('2026-03-09', NEW_YORK)).toBe('2026-03-09T04:00:00.000Z')
  expect(iso('2026-12-24', 'Asia/Tokyo')).toBe('2026-12-23T15:00:00.000Z')
})

test('one time falls on the day of its zone', () => {
  const late = Date.parse('2026-12-24T03:00:00Z')
  expect(dayOf(late, 'UTC') - dayOf(late, NEW_YORK)).toBe(1)
})

test('a relative day counts from today in the zone', () => {
  const now = Date.parse('2026-12-24T03:00:00Z')
  const first = readDay('2026-12-23', now, NEW_YORK) ?? 0
  expect(readDay('today', now, NEW_YORK)).toBe(first)
  expect(readDay('today+7', now, NEW_YORK)).toBe(first + 7)
  expect(readDay('today-30', now, NEW_YORK)).toBe(first - 30)
  for (const text of ['tomorrow', 'today+', 'today+12345', '2026-13-40', '24 Dec']) {
    expect(readDay(text, now, NEW_YORK), text).toBeUndefined()
  }
})

test('an unknown zone is refused', () => {
  expect(isZone(NEW_YORK)).toBe(true)
  expect(isZone('Mars/Olympus')).toBe(false)
})
