import type { AnchorHTMLAttributes, ReactElement } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { navigate, onMove, RouterLink } from './router.js'

// #290, ADR 0025: a move between pages keeps the document, and with it the
// channel to the server and what the page holds. Only an address that the
// server answers itself, or another site, loads a document.

const calls: string[] = []
beforeEach(() => {
  calls.length = 0
  const location = Object.assign(new URL('https://forms.test/inbox'), {
    assign: (to: URL) => calls.push(`load ${to}`),
  })
  vi.stubGlobal('window', {
    location,
    history: {
      pushState: (_state: unknown, _title: string, to: string) => calls.push(`push ${to}`),
      replaceState: (_state: unknown, _title: string, to: string) => calls.push(`replace ${to}`),
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })
})

/** Press a link, and say whether the browser would follow it by itself. */
function press(link: AnchorHTMLAttributes<HTMLAnchorElement>, keys: object = {}): boolean {
  const { props } = RouterLink(link) as ReactElement<{ onClick: (event: object) => void }>
  let kept = false
  const event = { button: 0, defaultPrevented: false, preventDefault: () => (kept = true), ...keys }
  props.onClick(event)
  return !kept
}

test('#290 a move changes the address and tells the page, and loads no document', () => {
  let heard = 0
  const stop = onMove(() => (heard += 1))
  navigate('/requests?view=overdue')
  navigate('/requests', { replace: true })
  stop()
  navigate('/forms')
  expect(calls).toEqual(['push /requests?view=overdue', 'replace /requests', 'push /forms'])
  expect(heard).toBe(2)
})

test('#290 an address that the server answers, and another site, load as a document', () => {
  navigate('/assets/icon.svg')
  navigate('https://example.org/')
  expect(calls).toEqual(['load https://forms.test/assets/icon.svg', 'load https://example.org/'])
})

test('#290 a link is an anchor: a plain press stays in the page, the browser keeps its own keys', () => {
  expect(press({ href: '/requests' })).toBe(false)
  expect(calls).toEqual(['push /requests'])
  for (const keys of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
    expect(press({ href: '/requests' }, keys)).toBe(true)
  }
  expect(press({ href: '/requests', target: '_blank' })).toBe(true)
  expect(press({ href: '/requests', download: 'list' })).toBe(true)
  expect(press({ href: 'https://example.org/' })).toBe(true)
  expect(calls).toHaveLength(1)
})
