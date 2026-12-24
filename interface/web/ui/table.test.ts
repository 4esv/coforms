import { describe, expect, it } from 'vitest'
import { rangeWords } from './filters.js'
import { columnsThatLeave, layout, wishOf } from './fit.js'
import { inOrder } from './inset.js'
import { pixel, proportional } from './table.js'

const COLUMNS = [
  { key: 'number', label: 'No', width: pixel(100) },
  { key: 'subject', label: 'No', width: proportional(1, { minWidth: 240 }) },
  { key: 'form', label: 'No', width: pixel(150), leaves: 1 },
  { key: 'requester', label: 'No', width: pixel(120), leaves: 2 },
  { key: 'updated', label: 'No', width: pixel(80), leaves: 3 },
  { key: 'due', label: 'No', width: pixel(110) },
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

describe('a heading', () => {
  it('has the room that its words need', () => {
    const narrow = [
      { key: 'waiting', label: 'Waiting for', sort: 'age', width: pixel(40), leaves: 1 },
    ]
    expect(columnsThatLeave(narrow, 100)).toEqual(['waiting'])
    expect(columnsThatLeave(narrow, 112)).toEqual([])
  })
})

describe('the width of a column', () => {
  const status = { key: 'status', label: 'Status', width: pixel(120) }
  it('follows its values, up to a limit, unless a person dragged it', () => {
    expect(wishOf(status)).toBe(120)
    expect(wishOf(status, { status: 90 })).toBe(90)
    expect(wishOf(status, { status: 900 })).toBe(264)
    expect(wishOf(status, { status: 90 }, { status: 200 })).toBe(200)
  })

  it('of the flexible one asks for no more than its longest value', () => {
    const subject = {
      key: 'subject',
      label: 'Subject',
      width: proportional(1, { minWidth: 160 }),
      wants: 300,
    }
    expect(wishOf(subject, { subject: 210 })).toBe(210)
    expect(wishOf(subject, { subject: 500 })).toBe(300)
    expect(wishOf(subject, { subject: 80 })).toBe(160)
  })
})

describe('the room of a table', () => {
  const columns = [
    { key: 'name', label: 'N', width: proportional(1, { minWidth: 100 }), wants: 200 },
    { key: 'title', label: 'T', width: proportional(3, { minWidth: 100 }), wants: 300 },
    { key: 'team', label: 'M', width: pixel(80), most: 120 },
  ]
  const natural = { name: 200, title: 300, team: 160 }
  const at = (room: number) =>
    [...layout(columns, room, natural).values()].map((width) => Math.round(width.value))
  it('left over goes to a cut column first, then to the flexible ones by share', () => {
    expect(at(620)).toEqual([200, 300, 120])
    expect(at(660)).toEqual([200, 300, 160])
    expect(at(720)).toEqual([210, 330, 180])
    expect(at(1088)).toEqual([300, 600, 188])
  })

  it('missing comes from the flexible ones, down to the least of each', () => {
    expect(at(470)).toEqual([150, 200, 120])
    expect(at(200)).toEqual([100, 100, 120])
  })
})

describe('the order of a table in a page', () => {
  it('puts a row without a value last in both directions', () => {
    const rows = [{ n: 2 }, { n: undefined }, { n: 9 }]
    const columns = [
      {
        key: 'n',
        label: 'N',
        width: pixel(40),
        cell: () => null,
        by: (row: (typeof rows)[0]) => row.n,
      },
    ]
    const by = (descending: boolean) =>
      inOrder(rows, columns, { key: 'n', descending }).map((row) => row.n)
    expect(by(true)).toEqual([9, 2, undefined])
    expect(by(false)).toEqual([2, 9, undefined])
  })
})

describe('a range of days', () => {
  it('reads as people say it', () => {
    expect(rangeWords('2026-12-01..2026-12-12', 'en-US')).toBe('Dec 1 – Dec 12')
    expect(rangeWords('2026-12-01..2026-12-01', 'en-US')).toBe('Dec 1')
    expect(rangeWords('7d', 'en-US')).toBeUndefined()
  })
})
