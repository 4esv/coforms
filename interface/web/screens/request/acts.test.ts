import { describe, expect, it } from 'vitest'
import { actsOf, inPlaceWords, turnWords } from './acts.js'

const name = (id: string): string => ({ a: 'Ann Lee', b: 'Bo Marsh', c: 'Cy Orr' })[id] ?? id

describe('whose turn it is', () => {
  it('puts the reader first and counts the rest', () => {
    expect(turnWords(['a'], 'me', name)).toBe('Ann Lee')
    expect(turnWords(['a', 'me'], 'me', name)).toBe('you and Ann Lee')
    expect(turnWords(['a', 'b', 'c'], 'me', name, 2)).toBe('Ann Lee, Bo Marsh +3')
    expect(turnWords(['a', 'b', 'me'], 'me', name, 2)).toBe('you and 4 others')
    expect(turnWords([], 'me', name)).toBe('')
  })

  it('names the reader who stands in, and not only the person who is away (AS-8)', () => {
    expect(inPlaceWords('Ann Lee', 0)).toBe('you for Ann Lee')
    expect(inPlaceWords('Ann Lee', 1)).toBe('you for Ann Lee, or 1 other person')
    expect(inPlaceWords('Ann Lee', 3)).toBe('you for Ann Lee, or 3 other people')
  })

  it('keeps the newest act of a step and leaves out an undone one', () => {
    const acts = actsOf([
      { seq: 1, at: 1, actor: 'a', type: 'step.completed@1', step: 'x', outcome: 'approve' },
      { seq: 2, at: 2, actor: 'b', type: 'step.completed@1', step: 'x', undone: true },
      { seq: 3, at: 3, actor: 'c', type: 'step.claimed@1', step: 'y' },
    ])
    expect(acts.get('x')?.actor).toBe('a')
    expect(acts.has('y')).toBe(false)
  })
})
