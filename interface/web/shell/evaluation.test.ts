import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { SessionContext, type SessionValue } from '../lib/session.js'
import { PeopleToChoose } from '../screens/sign-in/PeopleToChoose.js'
import { Shell } from './Shell.js'

// ID-7, #291: on the demo directory anyone who opens the server can act as
// anyone, and every page says so. The frame of every screen carries it.

// A page in a browser never needs the snapshot of a server, so our hooks pass none.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const useSyncExternalStore: typeof react.useSyncExternalStore = (watch, read, onServer) =>
    react.useSyncExternalStore(watch, read, onServer ?? read)
  return { ...react, useSyncExternalStore }
})
// What a browser gives the shell when its modules load.
vi.hoisted(() => {
  const nothing = (): void => undefined
  const location = new URL('http://localhost/requests')
  const query = { matches: false, addEventListener: nothing, removeEventListener: nothing }
  const browser = { addEventListener: nothing, removeEventListener: nothing }
  Object.assign(globalThis, {
    requestAnimationFrame: nothing,
    document: { ...browser, readyState: 'loading' },
    window: { ...browser, location, matchMedia: () => query },
  })
})

const PEOPLE = [
  { id: 'ana', displayName: 'Ana Ortiz', title: 'Student' },
  { id: 'bo', displayName: 'Bo Marsh' },
]
const ANYONE = 'Anyone who can open this server can act as anyone in it.'

/** The words of the frame around a screen, as one of the people. */
function frame(demoPeople: SessionValue['demoPeople']): string {
  const value = {
    session: { organization: '', grants: [], principal: PEOPLE[0] },
    me: PEOPLE[0],
    title: undefined,
    role: 'Member',
    can: () => false,
    demoPeople,
  } as unknown as SessionValue
  return renderToStaticMarkup(
    h(SessionContext, { value }, h(Shell, null, h('p', null, 'The screen')))
  )
}

test('ID-7 every page of a demo server says that anyone can act as anyone', () => {
  const page = frame(PEOPLE)
  expect(page).toContain('The screen')
  expect(page).toContain('Evaluation')
  expect(page).toContain(ANYONE)
})

test('ID-7 a page of any other server says nothing of it', () => {
  const page = frame(undefined)
  expect(page).toContain('The screen')
  expect(page).not.toContain('Evaluation')
  expect(page).not.toContain(ANYONE)
})

test('ID-7 the page that lists the people says it before anybody is chosen', () => {
  const page = renderToStaticMarkup(
    h(PeopleToChoose, {
      organization: '',
      people: PEOPLE,
      current: undefined,
      onChoose: async () => undefined,
    })
  )
  expect(page).toContain('Evaluation')
  expect(page).toContain(ANYONE)
})
