import { expect, test } from 'vitest'
import { mentionNews } from './sentences.js'

// WCAG 2.1 AA 4.1.3, VT-8: the people that an @ offers stand under a text field
// that keeps the focus, so the one that Enter takes is said.

const PEOPLE = [{ displayName: 'Ana Lima' }, { displayName: 'Anders Holt' }]

test('the person that Enter would name is said, with how many there are', () => {
  expect(mentionNews(PEOPLE, 0)).toBe('Ana Lima, 1 of 2. Press Enter to name them.')
  expect(mentionNews(PEOPLE, 1)).toBe('Anders Holt, 2 of 2. Press Enter to name them.')
})

test('nothing is said without an offer', () => {
  expect(mentionNews([], 0)).toBe('')
})
