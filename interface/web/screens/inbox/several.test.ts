import { expect, test } from 'vitest'
import { severalOf } from './several.js'

// VT-1, VT-13: the way from the inbox to a decision on several requests.

test('VT-13 the inbox leads to the list that selects several, when there are several', () => {
  expect(severalOf('assigned', 15)).toMatchObject([
    { label: 'Select several', href: '/requests?view=assigned' },
  ])
  // One needs no list, and nobody decides on what waits for others.
  expect(severalOf('assigned', 1)).toEqual([])
  expect(severalOf('assigned', undefined)).toEqual([])
  expect(severalOf('others', 15)).toEqual([])
})
