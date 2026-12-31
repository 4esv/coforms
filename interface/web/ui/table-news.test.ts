import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { DataTable, pixel, type TableSettings } from './table.js'

// WCAG 2.1 AA 4.1.3: a filter changes the rows far away from where the person
// types, and a key chooses a row without the focus on its box. A list says in
// one place how many rows there are and how many are chosen.

vi.mock('./phone.js', () => ({ usePhone: () => true }))
vi.stubGlobal('window', { innerWidth: 390, addEventListener: () => undefined })

const COLUMNS = [{ key: 'name', label: 'Name', width: pixel(100), cell: () => 'x' }]
const SETTINGS = {
  shown: ['name'],
  order: ['name'],
  widths: {},
  density: 'compact',
  kept: new Set(),
  tight: [],
} as unknown as TableSettings

const said = (more: object): string => {
  const html = renderToStaticMarkup(
    createElement(DataTable<{ id: string }>, {
      label: 'Requests',
      rows: [{ id: 'a' }, { id: 'b' }],
      rowKey: (row) => row.id,
      rowLabel: (row) => row.id,
      columns: COLUMNS,
      settings: SETTINGS,
      href: (row) => row.id,
      empty: 'Nothing',
      page: 1,
      size: 50,
      total: 379,
      onPage: () => undefined,
      phone: (row) => ({ title: row.id, detail: '' }),
      ...more,
    })
  )
  return /role="status"[^>]*>([^<]*)</.exec(html)?.[1] ?? 'no live region'
}

test('a list says how many rows it holds', () => {
  expect(said({})).toBe('Requests: 379')
  expect(said({ total: undefined })).toBe('Requests: 2')
  expect(said({ rows: [], total: 0 })).toBe('Requests: none')
})

test('a list says nothing while it reads, from a region that is there already', () => {
  expect(said({ rows: undefined, total: undefined })).toBe('')
})

test('a list says how many rows are chosen', () => {
  expect(said({ selected: new Set(['a', 'b']), onSelect: () => undefined })).toBe('2 selected')
})
