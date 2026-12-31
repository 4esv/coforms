import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { SubmitWaits } from './SubmitWaits.js'

test('RT-5 ADR 0007 a submit that waits says that this page has to stay open', () => {
  const said = renderToStaticMarkup(h(SubmitWaits))
  expect(said).toContain('This request is submitted when the connection returns')
  // The key of the queue is in this tab and nowhere else.
  expect(said).toContain('Keep this page open until then. The request is on this device only.')
})
