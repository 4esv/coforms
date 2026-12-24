import { expect, test } from 'vitest'
import { actionsOf, holds, marked, remember } from './commands.js'

// VT-10: what the command menu matches, marks and keeps.

test('VT-10 a label matches when it holds every word, in any order', () => {
  expect(holds('REQ-1042 Projector for room 204', 'room proj')).toBe(true)
  expect(holds('REQ-1042 Projector for room 204', 'room lamp')).toBe(false)
})

test('VT-10 the parts that the search met stand out and the label stays whole', () => {
  const parts = marked('Projector for room 204', 'ro 204')
  expect(parts.map((part) => part.text).join('')).toBe('Projector for room 204')
  expect(parts.filter((part) => part.hit).map((part) => part.text)).toEqual(['ro', 'ro', '204'])
  expect(marked('Forms', '')).toEqual([{ at: 0, text: 'Forms', hit: false }])
})

test('VT-10 the page offers what it does, not how to move in it', () => {
  const live = [
    { keys: 'mod+k', label: 'Search', group: 'Everywhere' },
    { keys: 'j', label: 'Next', group: 'Inbox' },
    { keys: 'u', label: 'Undo the last decision', group: 'Inbox' },
    { keys: 'a', label: 'Approve' },
    { keys: 'x', label: 'Reject' },
  ]
  expect(actionsOf(live).map((shortcut) => shortcut.label)).toEqual([
    'Approve',
    'Reject',
    'Undo the last decision',
  ])
})

test('VT-10 the newest request that was opened stands first, once', () => {
  expect(remember(['b', 'a'], 'a')).toEqual(['a', 'b'])
  expect(remember(['c', 'b', 'a'], 'd', 3)).toEqual(['d', 'c', 'b'])
})
