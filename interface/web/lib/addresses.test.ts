import { expect, test } from 'vitest'
import { movedTo } from './addresses.js'

// ADR 0025: an address from before the rebuild, such as one in an email that
// went out, opens the screen that took its place.
test('an old address leads to the present one', () => {
  const at = (path: string) => movedTo(new URL(path, 'http://coforms.test'))
  expect(at('/')).toBe('/inbox')
  expect(at('/app/?flow=travel&instance=abc')).toBe('/requests/abc')
  expect(at('/?flow=travel')).toBe('/requests/new/travel')
  expect(at('/?flow=travel&builder=1')).toBe('/forms/travel/edit/fields')
  expect(at('/?submissions=1&flow=travel&view=board')).toBe('/requests?form=travel&layout=board')
  expect(at('/?submissions=1&flow=travel&view=time')).toBe('/reports/travel')
  expect(at('/?queue=1')).toBe('/requests?view=no-assignee')
  expect(at('/?users=1')).toBe('/people')
  expect(at('/admin/audit')).toBe('/audit')
  expect(at('/forms/travel/new')).toBe('/requests/new/travel')
  expect(at('/requests/REQ-1042')).toBeUndefined()
})
