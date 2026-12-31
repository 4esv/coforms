import { expect, test } from 'vitest'
import { followName, type Typed } from './LiveText.js'

// #294, S03, A1: a name settles when its person leaves it. Until then another
// person may change it, and that must not take what is half typed.

const held: Typed = { text: 'Legal rev', name: 'Approval', id: 'approval', typing: true }

test('#294 a name that another person changes leaves what I am typing', () => {
  expect(followName(held, 'Counsel', 'approval')).toEqual({ ...held, name: 'Counsel' })
})

test('#294 a name that I do not type in follows the draft', () => {
  const idle = { ...held, text: 'Approval', typing: false }
  expect(followName(idle, 'Counsel', 'approval').text).toBe('Counsel')
  expect(followName(idle, 'Approval', 'approval')).toBe(idle)
})

test('#294 what I typed never goes to another step', () => {
  expect(followName(held, 'Finance', 'finance')).toEqual({
    text: 'Finance',
    name: 'Finance',
    id: 'finance',
    typing: false,
  })
})
