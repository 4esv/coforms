import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { InboxRow } from '../../data/inbox.js'
import { InboxList } from './InboxList.js'

// VT-1, FM-1: a row of the inbox, as a page draws it.

vi.mock('../../ui/status.js', () => ({
  Due: () => 'Due tomorrow',
  Face: () => null,
  useNow: () => 0,
}))

const row = (more: Partial<InboxRow> = {}): InboxRow =>
  ({
    id: 'i',
    number: 'REQ-1332',
    subject: 'Purchase: 24 workstations',
    flowSlug: 'purchase',
    flowTitle: 'Purchase requisition',
    starter: { id: 'monica', displayName: 'Monica Alvarez' },
    currentStep: 'manager',
    stepLabel: 'Manager approval',
    assignees: [],
    assigneeCount: 1,
    part: 'mine',
    ...more,
  }) as InboxRow

const words = (one: InboxRow): string =>
  renderToStaticMarkup(
    createElement(InboxList, {
      label: 'Assigned to me',
      groups: [{ key: 'week', label: 'This week', rows: [one] }],
      selected: undefined,
      unread: new Set<string>(),
      left: () => undefined,
      onSelect: () => undefined,
      onOpen: () => undefined,
      onMove: () => undefined,
      phone: true,
    })
  )
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')

test('VT-1 FM-1 a row says what the request costs before the words that a phone cuts', () => {
  expect(words(row({ amount: { value: 62_592, currency: 'USD' } }))).toContain(
    '$62,592.00 · Monica Alvarez · Purchase requisition · Manager approval'
  )
  // For whom the reader decides stays in front (AS-8).
  const away = { id: 'eleanor', displayName: 'Eleanor Whitcombe' }
  expect(words(row({ amount: { value: 539 }, standsFor: away }))).toContain(
    'for Eleanor Whitcombe · 539.00 · Monica Alvarez'
  )
  expect(words(row())).toContain('Due tomorrowMonica Alvarez · Purchase requisition')
})
