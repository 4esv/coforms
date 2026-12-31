import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// WCAG 2.1 AA 1.4.10, 1.4.4: a person who zooms to 400% on a laptop has a page
// of 320 by 256 pixels. Nothing may need more width than that, and what always
// shows (the bar at the top, the head of the page, the navigation at the thumb)
// may not take all of the height. Only a browser can prove the result; this
// keeps the two rules that make it possible.

const root = new URL('../', import.meta.url).pathname
/** 320 less the gutter of a phone at each side. */
const ROOM = 288

test('no column of a grid that repeats is wider than a zoomed page', () => {
  const wide = globSync('**/*.module.css', { cwd: root }).flatMap((file) =>
    [
      ...readFileSync(root + file, 'utf8').matchAll(/repeat\(auto-fi[lt]+, minmax\((\d+)px/g),
    ].flatMap(([, least]) => (Number(least) > ROOM ? [`${file}: ${least}px`] : []))
  )
  expect(wide).toEqual([])
})

test('in a short window the screen keeps a height to work in, and the page scrolls', () => {
  const shell = readFileSync(`${root}shell/shell.module.css`, 'utf8')
  const short = /@media \(height < (\d+)px\) \{([\s\S]*?)\n\}/.exec(shell)
  // A laptop of 720 pixels at 200% leaves 360.
  expect(Number(short?.[1])).toBeGreaterThan(360)
  expect(short?.[2]).toMatch(/\.main \{[^}]*overflow: auto/)
  expect(Number(/\.screen \{[^}]*block-size: (\d+)px/.exec(short?.[2] ?? '')?.[1])).toBeGreaterThan(
    400
  )
})
