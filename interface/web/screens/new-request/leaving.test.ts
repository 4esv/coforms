// A page that goes away, on a phone above all, where no page is asked before
// it ends (RT-3, I15).

import { expect, test, vi } from 'vitest'
import { commitTyped } from '../../ui/form/typed.js'
import { onLeaving } from './leaving.js'

/** An input that has the focus, in a field of this kind. */
const typing = (control: string) => {
  const calls: string[] = []
  const input = {
    closest: (selector: string) => (selector.includes(`"${control}"`) ? {} : null),
    blur: () => calls.push('blur'),
    focus: () => calls.push('focus'),
  }
  return { document: { activeElement: input } as unknown as Document, calls }
}

test('an amount that is being typed counts at once, and the focus stays in it', () => {
  for (const control of ['number', 'money', 'date', 'repeating']) {
    const { document, calls } = typing(control)
    commitTyped(document)
    expect(calls, control).toEqual(['blur', 'focus'])
  }
})

test('a text that is being typed counts already, so nothing touches it', () => {
  const { document, calls } = typing('text')
  commitTyped(document)
  commitTyped({ activeElement: null } as unknown as Document)
  expect(calls).toEqual([])
})

test('a page that is put away saves what was typed, and one that comes back does nothing', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null })
  const save = vi.fn()
  const stop = onLeaving(save, page as unknown as Document)
  page.dispatchEvent(new Event('visibilitychange'))
  expect(save).not.toHaveBeenCalled()
  page.visibilityState = 'hidden'
  page.dispatchEvent(new Event('visibilitychange'))
  expect(save).toHaveBeenCalledOnce()
  stop()
  page.dispatchEvent(new Event('visibilitychange'))
  expect(save).toHaveBeenCalledOnce()
})
