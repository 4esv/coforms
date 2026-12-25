import { expect, test } from 'vitest'
import {
  addressOfNote,
  byDay,
  byRequest,
  isNews,
  type Notification,
  notificationWords,
} from './notifications.js'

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
  expect(notificationWords(note({ step: 'budget_check' }))).toBe('Assigned to you for Budget check')
  expect(
    notificationWords(note({ kind: 'decided', outcome: 'approve', step: 'legal', actor }))
  ).toBe('Omar Reyes approved this (Legal)')
  expect(
    notificationWords(
      note({
        kind: 'decided',
        outcome: 'conditions',
        outcomeLabel: 'Approve with conditions',
        step: 'legal',
        actor,
      })
    )
  ).toBe('Omar Reyes approved this with conditions (Legal)')
  // A part of a step says for whom the work is, and that the part has approved (WF-6).
  const part = { step: 'reviews', partLabel: 'Finance' }
  expect(notificationWords(note(part))).toBe('Assigned to you for Reviews: Finance')
  const approved = { ...part, kind: 'decided' as const, outcome: 'approve', actor }
  expect(notificationWords(note({ ...approved, partApproved: true }))).toBe(
    'Finance approved this (Reviews)'
  )
  expect(notificationWords(note(approved))).toBe('Omar Reyes approved this (Reviews: Finance)')
  expect(notificationWords(note({ kind: 'returned', actor }))).toBe(
    'Omar Reyes returned it for changes'
  )
  expect(notificationWords(note({ kind: 'new_kind' }))).toBe('New kind')
})

test('AG-2 what an agent did for a person names both', () => {
  const lee = { id: 'lee', displayName: 'Lee Okafor' }
  const agent = { id: 'agent-1', name: 'Desk helper' }
  expect(notificationWords(note({ kind: 'mentioned', actor: lee, agent }))).toBe(
    'Lee Okafor, through Desk helper, mentioned you'
  )
  expect(notificationWords(note({ kind: 'assigned', actor: lee, agent }))).toContain(
    'by Lee Okafor, through Desk helper'
  )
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

test('VT-11 one request is one entry, and work that waits is counted by the Inbox', () => {
  const other = { ...note({}).request, id: 'r2' }
  const groups = byRequest([
    note({ id: 'a', at: 9, kind: 'reminder' }),
    note({ id: 'b', at: 8, kind: 'decided', request: other }),
    note({ id: 'c', at: 7, kind: 'mentioned' }),
    note({ id: 'd', at: 6, kind: 'assigned', request: { ...other, id: 'r3' } }),
  ])
  expect(groups.map((group) => [group.id, group.at, group.unread])).toEqual([
    ['r1', 9, true],
    ['r2', 8, true],
    ['r3', 6, false],
  ])
  expect(isNews(note({ kind: 'mentioned', read: true }))).toBe(false)
})
