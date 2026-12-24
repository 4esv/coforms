import { expect, test } from 'vitest'
import { MAX_POINTS, MAX_STROKES, readMark, SIGNATURE_BOX } from '../engine/signature.js'
import { checkWords, pathOf, simplify, toBox } from '../interface/app/signature.js'

// FM-8, ADR 0020: the geometry of a drawn signature and the words of a check.

const rect = { left: 10, top: 20, width: 300, height: 100 }

test('FM-8 a point of the page becomes whole numbers inside the box', () => {
  expect(toBox(160, 70, rect)).toEqual([300, 100])
  expect(toBox(-50, 500, rect)).toEqual([0, 200])
  expect(toBox(12.3, 21.7, rect).every(Number.isInteger)).toBe(true)
  expect([SIGNATURE_BOX.width, SIGNATURE_BOX.height]).toEqual([600, 200])
})

test('FM-8 a long drawing loses its straight points and still reads as a mark', () => {
  expect(simplify([0, 0, 10, 0, 20, 0, 30, 0])).toEqual([0, 0, 30, 0])
  expect(simplify([0, 0, 50, 50, 100, 0])).toEqual([0, 0, 50, 50, 100, 0])
  // A finger that moves for ten seconds at 120 points each second.
  const wave = Array.from({ length: 1200 }, (_, index) => [
    Math.round(index / 2),
    Math.round(100 + 80 * Math.sin(index / 25)),
  ]).flat()
  const small = simplify(wave)
  expect(small.length).toBeLessThan(wave.length / 3)
  expect(readMark({ drawn: [small] })).toHaveProperty('strokes')
  expect(MAX_POINTS).toBe(1200)
  expect(MAX_STROKES).toBe(64)
})

test('FM-8 path data holds numbers and commands only, whatever the input holds', () => {
  expect(pathOf([0, 0, 10, 10])).toBe('M0 0L10 10')
  expect(pathOf([0, 0, 10, 10, 20, 0])).toBe('M0 0Q10 10 15 5L20 0')
  const hostile = ['0"/><script>', 0, 10, 10] as unknown as number[]
  expect(pathOf(hostile)).toMatch(/^M(NaN|[-\d.]+) /)
  expect(pathOf(hostile)).not.toContain('<')
})

test('FM-8 the check in words', () => {
  const view = {
    field: 'approval',
    step: 'director',
    signer: 'user:ingrid',
    at: 1,
    method: 'typed',
    statement: 'I approve',
    state: 'changed',
    changed: [{ key: 'total', label: 'Total' }, { key: 'item' }],
  }
  expect(checkWords(view)).toBe('Changed after signing: Total, item')
  expect(checkWords({ ...view, otherChange: true })).toBe(
    'Changed after signing: Total, item, more'
  )
  expect(checkWords({ ...view, changed: [], otherChange: true })).toBe(
    'Changed after signing: something you cannot see here'
  )
  expect(checkWords({ ...view, changed: [], state: 'valid' })).toBe('Nothing changed since')
})
