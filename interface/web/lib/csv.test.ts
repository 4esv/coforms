import { expect, it } from 'vitest'
import { csvOf } from './csv.js'

it('writes a file that a spreadsheet reads and does not run', () => {
  expect(
    csvOf([
      ['Subject', 'Total'],
      ['Chairs, "ergonomic"', -12.5],
      ['=HYPERLINK("x")', undefined],
      ['Two\nlines', 0],
      ['a;=cmd|x', 0],
    ])
  ).toBe(
    '\uFEFFSubject,Total\r\n"Chairs, ""ergonomic""",-12.5\r\n"\'=HYPERLINK(""x"")",\r\n"Two\nlines",0\r\n"a;\'=cmd|x",0\r\n'
  )
})
