import { expect, test } from 'vitest'
import { holdsTerms, searchRank, searchTerms } from '../engine/search.js'

// VT-10, I6: how a search reads its words and orders what it finds.

test('VT-10 every word must be there, in any order, without case and accents', () => {
  const texts = ['REQ-1042', 'José Ruiz', 'Travel to Leeds']
  for (const q of ['leeds jose', '#1042', 'req-1042', 'TRAVEL', 'eeds']) {
    expect(holdsTerms(searchTerms(q), texts), q).toBe(true)
  }
  for (const q of ['leeds hull', '1043', '', '   ', '#']) {
    expect(holdsTerms(searchTerms(q), texts), q).toBe(false)
  }
})

test('VT-10 the number comes first, then the start of a name, a word of it, and any part', () => {
  const rank = (q: string) => searchRank(searchTerms(q), 'REQ-1042', 'Travel to Leeds')
  expect(['1042', 'travel to', 'leeds', 'avel'].map(rank)).toEqual([0, 1, 2, 3])
})
