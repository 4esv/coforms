import { expect, test } from 'vitest'
import { leadsTo, returnPath } from './leads.js'

const here = 'https://forms.example.org'

test('ID-2 a sign-in returns to a page of this server and nowhere else', () => {
  expect(returnPath('/requests/REQ-1042?panel=comments#c2', here)).toBe(
    '/requests/REQ-1042?panel=comments#c2'
  )
  for (const away of ['//evil.test', '/\\evil.test', '/a/..//evil.test', 'https://evil.test', null])
    expect(returnPath(away, here), String(away)).toBe('/')
  expect(returnPath('/sign-in?returnTo=/x', here)).toBe('/')
})

test('ID-2 the page says what opens after it, without a raw id', () => {
  expect(leadsTo('/requests/REQ-1042')).toBe('REQ-1042')
  expect(leadsTo('/requests/0b2c7a52-aa')).toBe('a request')
  expect(leadsTo('/requests/new/purchase')).toBe('a new request')
  expect(leadsTo('/reports?from=1')).toBe('Reports')
  expect(leadsTo('/inbox')).toBeUndefined()
  expect(leadsTo('/')).toBeUndefined()
})
