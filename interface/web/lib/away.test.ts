import { expect, test } from 'vitest'
import {
  awayWords,
  dayAfter,
  dayIn,
  dayWords,
  formWords,
  forWhom,
  isMine,
  mayWords,
  periodWords,
} from './away.js'

// #318, AS-8, S21: what the interface says about a person who is away.

const NOW = Date.UTC(2026, 6, 6, 12)
const day = (text: string) => dayWords(text, NOW).replace(/^July 14$/, '14 July')

test('AS-8 a day of the server is the same day in every time zone', () => {
  expect(day('2026-07-14')).toBe('14 July')
  expect(dayWords('2027-07-14', NOW)).toContain('2027')
  expect(dayWords('soon', NOW)).toBe('soon')
  const standIn = { id: 'd', displayName: 'Dana Lin' }
  expect(awayWords({ until: '2026-07-14', standIn }, NOW)).toBe(
    `away until ${dayWords('2026-07-14', NOW)}, Dana Lin stands in`
  )
})

test('AS-8 the days of a form are those of the installation', () => {
  const late = Date.UTC(2026, 6, 14, 2)
  expect(dayIn(late, 'UTC')).toBe('2026-07-14')
  expect(dayIn(late, 'America/New_York')).toBe('2026-07-13')
  // A day has 23 hours when the clock changes, and the next day is still the next one.
  expect(dayAfter('2027-03-13', 1)).toBe('2027-03-14')
  expect(dayAfter('2026-12-31', 89)).toBe('2027-03-30')
  expect(periodWords({ from: '2026-07-14', until: '2026-07-14' }, NOW)).not.toContain('to')
})

test('AS-8 an absence says for which forms it is', () => {
  const titles: Readonly<Record<string, string>> = { a: 'Travel', b: 'Purchase', c: 'Contract' }
  const words = (...flows: string[]) => formWords(flows, (slug) => titles[slug])
  expect(words('*')).toBe('Every form')
  expect(words('a')).toBe('Travel')
  expect(words('a', 'b')).toBe('Travel and Purchase')
  expect(words('a', 'b', 'c')).toBe('Travel and 2 more')
  // A form that the reader may not open has no title here, and it still counts.
  expect(words('x')).toBe('1 form')
  expect(words('x', 'a')).toBe('Travel and 1 more')
})

test('AS-8 the sentence before the act says what the stand-in can do and what they cannot', () => {
  const [can, cannot] = mayWords({ standIn: 'Dana Lin', person: undefined, everyForm: true })
  expect(can).toBe(
    'Dana Lin can open the requests that wait for you by name, and decide them with the outcomes that you could choose. They act in their own name, and the history says that it was for you.'
  )
  expect(cannot).toContain('sign as you')
  const [theirs] = mayWords({ standIn: undefined, person: 'Ruth Okafor', everyForm: false })
  expect(theirs).toMatch(/^The person that you choose can open the requests of these forms/)
  expect(theirs).toContain('outcomes that Ruth Okafor could choose')
})

test('AS-8 what waits for a person is the turn of the reader who stands in for them', () => {
  expect(isMine({}, 'me', 'me')).toBe(true)
  expect(isMine({ standsFor: 'ruth' }, 'ruth', 'me')).toBe(true)
  expect(isMine({}, 'ruth', 'me')).toBe(false)
  expect(isMine({ standsFor: 'ruth' }, undefined, 'me')).toBe(false)
  expect(forWhom('Ruth Okafor')).toBe(' for Ruth Okafor')
  expect(forWhom(undefined)).toBe('')
})
