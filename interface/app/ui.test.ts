import { expect, test } from 'vitest'
import { isPage, resolvePage } from './router.js'
import { duration, initials, ply, relativeTime, serialOf, stableIndex } from './ui.js'

test('a step keeps one sheet colour, and the seventh step starts again (#290)', () => {
  expect([0, 1, 5, 6, 13].map(ply)).toEqual(['ply-0', 'ply-1', 'ply-5', 'ply-0', 'ply-1'])
  expect(ply(-1)).toBe('ply-5')
})

test('a time reads as a distance from now', () => {
  const now = 1_000_000_000
  expect(relativeTime(now - 10_000, now)).toBe('just now')
  expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 hours ago')
  expect(relativeTime(now + 86_400_000, now)).toBe('in 1 day')
  expect(duration(90_000)).toBe('2 minutes')
  expect(duration(0)).toBe('1 second')
})

test('a person shows as the same initials and tint everywhere', () => {
  expect(initials('Ana Ruiz')).toBe('AR')
  expect(initials('user:ana')).toBe('A')
  expect(initials('Jo van der Berg')).toBe('JB')
  expect(initials('')).toBe('?')
  // Initials come from the name alone.
  expect(initials('Eric Halvorsen (you)')).toBe('EH')
  expect(initials('Dr. Ana Ruiz')).toBe('AR')
  expect(initials('Martin Hale Jr.')).toBe('MH')
  expect(initials('Martin Hale III, PhD')).toBe('MH')
  expect(initials('Ludwig van der Meer (they/them)')).toBe('LM')
  expect(initials('Cher')).toBe('C')
  // A name that is only a suffix or a title stays a name.
  expect([initials('Jr'), initials('Dr.'), initials('(you)')]).toEqual(['J', 'D', 'Y'])
  expect(stableIndex('user:ana', 6)).toBe(stableIndex('user:ana', 6))
})

test('the number of a submission comes from its id', () => {
  expect(serialOf('instance-42')).toBe('0042')
  expect(serialOf('7f3a21bc-0d1e-4f55-9a43-0123456789ab')).toBe('7F3A21')
  expect(serialOf('7f3a21bc-0d1e-4f55-9a43-000000000012')).toBe('7F3A21')
})

test('a link to a page keeps the harness principal, any other link does not', () => {
  const from = new URL('http://forms.test/app/?slug=leave&actor=user%3Aana')
  expect(resolvePage('/?inbox=1', from).search).toBe('?inbox=1&actor=user%3Aana')
  expect(resolvePage('/?inbox=1', new URL('http://forms.test/')).search).toBe('?inbox=1')
  expect(isPage(new URL('http://forms.test/?users=1'), from)).toBe(true)
  expect(isPage(new URL('http://forms.test/docs/'), from)).toBe(false)
  expect(isPage(new URL('http://other.test/'), from)).toBe(false)
  expect(resolvePage('/docs/', from).search).toBe('')
})
