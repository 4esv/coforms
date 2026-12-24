import { expect, test } from 'vitest'
import { linesOf, pasteOptions } from './options.js'

test('FM-1 a pasted list becomes options', () => {
  expect(linesOf('- Red\r\n2) Green\n\nBlue\tcolumn two\nRed\n')).toEqual(['Red', 'Green', 'Blue'])
  expect(linesOf('1100 Laboratory equipment\n1200 Supplies')).toEqual([
    '1100 Laboratory equipment',
    '1200 Supplies',
  ])
})

test('FM-1 a list replaces the options that nobody wrote, and joins the others', () => {
  expect(pasteOptions(['Option 1', 'Option 2'], 0, ['Red', 'Green'])).toEqual(['Red', 'Green'])
  expect(pasteOptions(['Red', 'Blue'], 0, ['Red', 'Green'])).toEqual(['Red', 'Green', 'Blue'])
})
