import { expect, test } from 'vitest'
import { type ChoiceFilter, narrowedWords } from './filters.js'

// VT-7: what a list is narrowed to, in words, where a phone has no chips.

const status: ChoiceFilter = {
  key: 'status',
  label: 'Status',
  value: '',
  many: true,
  options: [
    { value: 'waiting', label: 'Open' },
    { value: 'rejected', label: 'Rejected' },
  ],
}
const due: ChoiceFilter = { key: 'due', label: 'Due', value: '', days: true, options: [] }

test('VT-7 a narrowed list says by what, and an open one says nothing', () => {
  expect(narrowedWords('', [status, due])).toBe('')
  expect(
    narrowedWords('workstations', [
      { ...status, value: 'waiting,rejected' },
      { ...due, value: '2026-12-01..2026-12-12' },
    ])
  ).toBe('“workstations” · Status: Open, Rejected · Due: Dec 1 – Dec 12')
})

test('VT-7 a choice that is gone is still said, and a filter that does not count here is not', () => {
  expect(narrowedWords('', [{ ...status, value: 'gone' }])).toBe('Status: gone (removed)')
  expect(narrowedWords('', [{ ...status, value: 'waiting', shown: false }])).toBe('')
})
