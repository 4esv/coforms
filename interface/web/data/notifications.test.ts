import { expect, test } from 'vitest'
import { addressOfNote, byDay, type Notification, notificationWords } from './notifications.js'

// VT-11: what a notification says, where it leads and under which day it stands.

const note = (more: Partial<Notification>): Notification => ({
  id: 'n1',
  seq: 1,
  at: 0,
  kind: 'assigned',
  read: false,
  request: { id: 'r1', number: 'REQ-1', subject: 'Pumps', flowSlug: 'p', flowTitle: 'Purchase' },
  ...more,
})
const actor = { id: 'o', displayName: 'Omar Reyes' }

test('VT-11 a notification says who did what, and never a raw kind', () => {
  expect(notificationWords(note({ step: 'budget_check' }))).toBe('Assigned to you at Budget check')
  expect(
    notificationWords(note({ kind: 'decided', outcome: 'approve', step: 'legal', actor }))
  ).toBe('Approved at Legal by Omar Reyes')
  expect(notificationWords(note({ kind: 'returned', actor }))).toBe(
    'Omar Reyes returned it for changes'
  )
  expect(notificationWords(note({ kind: 'new_kind' }))).toBe('New kind')
})

test('VT-11 a mention opens the comments', () => {
  expect(addressOfNote(note({ kind: 'mentioned' }))).toBe('/requests/r1?panel=comments')
  expect(addressOfNote(note({}))).toBe('/requests/r1')
})

test('VT-11 the days follow each other, with words for the two nearest', () => {
  const at = (text: string): number => new Date(text).getTime()
  const days = byDay(
    [
      note({ id: 'a', at: at('2026-12-24T09:00') }),
      note({ id: 'b', at: at('2026-12-24T00:10') }),
      note({ id: 'c', at: at('2026-12-23T23:50') }),
      note({ id: 'd', at: at('2025-11-02T10:00') }),
    ],
    at('2026-12-24T12:00')
  )
  expect(days.map((day) => day.items.map((one) => one.id))).toEqual([['a', 'b'], ['c'], ['d']])
  expect(days.slice(0, 2).map((day) => day.label)).toEqual(['Today', 'Yesterday'])
  expect(days[2]?.label).toContain('2025')
})
