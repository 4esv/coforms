import { expect, test } from 'vitest'
import { controlName, type Named } from './control.js'

// RT-2, #294: what the others read about the control that a person is in.

const element = (given: {
  readonly tag?: string
  readonly text?: string
  readonly label?: string
  readonly attributes?: Readonly<Record<string, string>>
  readonly outside?: true
}): Named => ({
  tagName: given.tag ?? 'INPUT',
  textContent: given.text ?? '',
  getAttribute: (name) => given.attributes?.[name] ?? null,
  closest: () => (given.outside ? null : {}),
  labels: given.label === undefined ? [] : [{ textContent: given.label }],
  ownerDocument: {
    getElementById: (id) => (id === 'due' ? { textContent: 'Due after ' } : null),
  },
})

test('#294 RT-2 a control is called what its label says', () => {
  expect(controlName(element({ label: ' Help  text ' }))).toBe('Help text')
  expect(controlName(element({ attributes: { 'aria-labelledby': 'due gone' } }))).toBe('Due after')
  expect(controlName(element({ attributes: { 'aria-label': 'Final step' } }))).toBe('Final step')
  expect(controlName(element({ tag: 'BUTTON', text: 'Add part' }))).toBe('Add part')
})

test('#294 RT-2 I8 what a person types is never told, nor a control that changes no setting', () => {
  expect(controlName(element({ tag: 'TEXTAREA', text: 'half a sentence' }))).toBeUndefined()
  expect(controlName(element({ label: 'Search', outside: true }))).toBeUndefined()
})
