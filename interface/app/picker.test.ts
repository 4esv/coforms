import { expect, test } from 'vitest'
import { matching } from './picker.js'

// Issue #290, AS-6: a person is found by name, title or address, not by id.

const people = [
  { id: '1', displayName: 'Rosalind Pike', title: 'Head of Finance' },
  { id: '2', displayName: 'Priyanka Deshmukh', title: 'Head of Learning' },
  { id: '3', displayName: 'Arjun Pillai', title: 'Assistant', email: 'arjun@example.org' },
]
const names = (text: string): readonly string[] =>
  matching(people, text).map((person) => person.displayName)

test('#290 the picker puts a first name before a later word, a title or an address', () => {
  expect(names('p')).toEqual(['Priyanka Deshmukh', 'Rosalind Pike', 'Arjun Pillai'])
  expect(names('finance')).toEqual(['Rosalind Pike'])
  expect(names('ARJUN@')).toEqual(['Arjun Pillai'])
  expect(names('  ')).toHaveLength(3)
  expect(names('nobody')).toEqual([])
})
