import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { SessionValue } from '../lib/session.js'

// #290, A9, I8, ADR 0025: one navigation names the places, each place is a
// screen in a file of its own, and nobody is offered a place that is closed to
// them. The server still authorizes every read.

const WEB = join(import.meta.dirname, '..')

vi.stubGlobal('__DEV_PAGES__', false)
const { match } = await import('../lib/router.js')
const { ROUTES } = await import('../routes.js')
const { entryOf, navFor } = await import('./nav.js')

const session = (...scopes: readonly string[]): SessionValue =>
  ({ can: (scope: string) => scopes.includes(scope) }) as unknown as SessionValue
const REQUESTER = session()
const ADMINISTRATOR = session(
  ...['flow.build', 'flow.edit', 'org.grants', 'org.teams', 'org.connectors']
)
const places = (of: SessionValue): readonly string[] =>
  navFor(of).flatMap((group) => group.entries.map((entry) => entry.label))

test('#290 the navigation names the places that a person may open', () => {
  expect(places(REQUESTER)).toEqual(['Inbox', 'Requests', 'Drafts', 'Reports'])
  expect(places(ADMINISTRATOR)).toEqual([
    ...['Inbox', 'Requests', 'Drafts', 'Forms', 'Reports'],
    ...['People', 'Groups and teams', 'Roles and access', 'Connections', 'Agents', 'Email'],
    'Audit log',
  ])
})

test('#290 every place is an address with a screen, and a page inside it belongs to it', () => {
  const groups = navFor(ADMINISTRATOR)
  for (const { href } of groups.flatMap((group) => group.entries)) {
    expect(
      ROUTES.some((route) => match(route.path, href) !== undefined),
      href
    ).toBe(true)
    expect(entryOf(href, groups)).toBe(href)
  }
  expect(entryOf('/requests/REQ-1042', groups)).toBe('/requests')
  expect(entryOf('/forms/travel/edit/workflow', groups)).toBe('/forms')
  expect(entryOf('/access/roles/administrator', groups)).toBe('/access')
  expect(entryOf('/requests/new/travel', groups), 'it has a button of its own').toBeUndefined()
})

test('#290 ADR 0025 every screen is a file of its own that loads when somebody opens it', () => {
  const routes = readFileSync(join(WEB, 'routes.ts'), 'utf8')
  const files = [...routes.matchAll(/import\('(\.\/screens\/[^']+)\.js'\)/g)].map(
    ([, file]) => file
  )
  expect(files).toHaveLength(ROUTES.length)
  expect(routes, 'the start of the page loads no screen').not.toMatch(/from '\.\/screens/)
  for (const file of files) {
    expect(readFileSync(join(WEB, `${file}.tsx`), 'utf8'), file).toContain(
      'export default function'
    )
  }
})
