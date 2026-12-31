import { expect, test } from 'vitest'
import { arrived, newsOfPage, startMove } from './arrival.js'

// WCAG 2.1 AA 2.4.3, 4.1.3: a move between two pages loads no document, so the
// browser says nothing. The interface puts the focus on the title of the new
// page when the control that was pressed is gone, and says the title when the
// focus stayed where it was, as on an entry of the navigation.

/** A document with a title that can have the focus, and one other control. */
function page(on: 'nothing' | 'navigation', hasTitle = true) {
  const body = {}
  const navigation = {}
  const document = {
    body,
    activeElement: on === 'nothing' ? body : navigation,
    querySelector: () => (hasTitle ? { focus: () => (document.activeElement = title) } : null),
  }
  const title = {}
  return { document: document as unknown as Document, at: () => document.activeElement, title }
}

test('the first page leaves the focus to the browser and says nothing', () => {
  const { document, at, title } = page('nothing')
  arrived('Inbox', document)
  expect(at()).not.toBe(title)
  expect(newsOfPage()).toBe('')
})

test('after a move the focus goes to the title when it was lost, once', () => {
  startMove()
  const { document, at, title } = page('nothing')
  arrived('REQ-1042', document)
  expect(at()).toBe(title)
  expect(newsOfPage()).toBe('')
  const later = page('nothing')
  arrived('REQ-1042, renamed', later.document)
  expect(later.at()).not.toBe(later.title)
})

test('after a move the title is said when the focus stayed on the navigation', () => {
  startMove()
  const { document, at, title } = page('navigation')
  arrived('Reports', document)
  expect(at()).not.toBe(title)
  expect(newsOfPage()).toBe('Reports')
  // The next page is news again, also when it has the same title.
  startMove()
  expect(newsOfPage()).toBe('')
})

test('a page that still loads is said, and its title takes the focus when it is there', () => {
  startMove()
  arrived('Purchase requisition', page('nothing', false).document)
  expect(newsOfPage()).toBe('Purchase requisition')
  const { document, at, title } = page('nothing')
  arrived('Purchase requisition', document)
  expect(at()).toBe(title)
})
