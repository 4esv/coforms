import { afterEach, expect, test, vi } from 'vitest'
import { goToSection } from './Form.js'

// WCAG 2.1 AA 2.4.3: a link to a part of the form leads the keyboard there and
// not only the eyes, and a person who asked for less motion gets none.

vi.mock('../../lib/session.js', () => ({ usePeople: () => ({ people: [] }) }))
afterEach(() => vi.unstubAllGlobals())

function go(reduced: boolean): readonly unknown[] {
  const did: unknown[] = []
  const section = {
    scrollIntoView: ({ behavior }: { behavior: string }) => did.push(behavior),
    focus: (options: object) => did.push(options),
  }
  vi.stubGlobal('document', {
    getElementById: (id: string) => (id === 'section-a' ? section : null),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  vi.stubGlobal('requestAnimationFrame', (then: () => void) => then())
  goToSection('a')
  return did
}

test('a link to a section scrolls to it and moves the focus there', () => {
  expect(go(false)).toEqual(['smooth', { preventScroll: true }])
})

test('it jumps when the person asked for less motion', () => {
  expect(go(true)).toEqual(['auto', { preventScroll: true }])
})
