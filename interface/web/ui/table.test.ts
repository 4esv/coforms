import { describe, expect, it } from 'vitest'
import { rangeWords } from './filters.js'
import { columnsThatLeave, pixel, proportional } from './table.js'

const COLUMNS = [
  { key: 'number', width: pixel(100) },
  { key: 'subject', width: proportional(1, { minWidth: 240 }) },
  { key: 'form', width: pixel(150), leaves: 1 },
  { key: 'requester', width: pixel(120), leaves: 2 },
  { key: 'updated', width: pixel(80), leaves: 3 },
  { key: 'due', width: pixel(110) },
]

describe('the columns of a narrow window', () => {
  it('leave by their order until the rest fits', () => {
    expect(columnsThatLeave(COLUMNS, 800)).toEqual([])
    expect(columnsThatLeave(COLUMNS, 799)).toEqual(['updated'])
    expect(columnsThatLeave(COLUMNS, 650)).toEqual(['updated', 'requester'])
    expect(columnsThatLeave(COLUMNS, 200)).toEqual(['updated', 'requester', 'form'])
  })

  it('stay when a person turned them on, and count the width that a person dragged', () => {
    expect(columnsThatLeave(COLUMNS, 700, {}, new Set(['updated']))).toEqual(['requester'])
    expect(columnsThatLeave(COLUMNS, 800, { due: 200 })).toEqual(['updated', 'requester'])
  })
})

describe('a range of days', () => {
  it('reads as people say it', () => {
    expect(rangeWords('2026-12-01..2026-12-12', 'en-US')).toBe('Dec 1 – Dec 12')
    expect(rangeWords('2026-12-01..2026-12-01', 'en-US')).toBe('Dec 1')
    expect(rangeWords('7d', 'en-US')).toBeUndefined()
  })
})
