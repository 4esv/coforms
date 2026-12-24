import { describe, expect, it } from 'vitest'
import type { SavedView } from '../../client/client.js'
import { filterOf } from './requests.js'
import { addressOf, differs, keptOf } from './views.js'

const search = (address: Readonly<Record<string, string | null>>): URLSearchParams =>
  new URLSearchParams(
    Object.entries(address).filter((entry): entry is [string, string] => entry[1] !== null)
  )

describe('a saved view', () => {
  it.each([
    '',
    'view=mine&form=travel&due=overdue',
    'status=done,rejected&assignee=me&requester=p-1&submitted=30d&returned=1',
    'due=7d&updated=2026-12-01..2026-12-12&sort=due',
    'form=travel&sort=field:total&order=desc',
    'view=assigned&sort=number&order=asc',
    'form=travel&step=finance&q=leeds&sort=subject&order=desc',
  ])('opens the filters that it was made from: %s', (address) => {
    const filter = filterOf(new URLSearchParams(address))
    const kept = keptOf(filter)
    const again = filterOf(search(addressOf(kept)))
    expect(again).toEqual(filter)
    expect(differs(again, kept as SavedView)).toBe(false)
  })

  it('knows when a filter moved away from it', () => {
    const kept = keptOf(filterOf(new URLSearchParams('form=travel'))) as SavedView
    expect(differs(filterOf(new URLSearchParams('form=travel&q=leeds')), kept)).toBe(true)
  })

  it('keeps a built-in view as the state that it stands for', () => {
    expect(keptOf(filterOf(new URLSearchParams('view=overdue'))).query).toEqual({
      state: 'overdue',
    })
  })
})
