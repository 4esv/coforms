// The browser edition: the start of one device. The page answers `hello` with a
// port, an address and perhaps a person to be; then the interface starts as it
// does from interface/app/index.html.

import { connect, type FromFrame, followLinks, type Start, fetch as send } from './frame.js'
import { followSwipes } from './swipe.js'

addEventListener('message', async (event: MessageEvent<Start | { type: 'back' }>) => {
  if (event.source !== parent) return
  const message = event.data
  if (message.type === 'back') {
    const { history } = await import('./frame.js')
    history.back()
    return
  }
  if (message.type !== 'start') return
  connect(message, event.ports[0])
  followLinks()
  followSwipes(window, (to) => {
    const swipe: FromFrame = { type: 'swipe', to }
    parent.postMessage(swipe, '*')
  })
  if (message.principal !== undefined) await become(message.principal)
  // @ts-expect-error: the build answers this module with the script of index.html
  await import('virtual:interface')
})

/** Sign this device in as a person; a session that is open gives its token (ADR 0012). */
async function become(principal: string): Promise<void> {
  const session = await send('/api/v1/session')
  const token = session.ok ? (await session.json()).csrfToken : undefined
  await send('/api/v1/auth/demo', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { 'x-csrf-token': token }),
    },
    body: JSON.stringify({ principal }),
  })
}

const hello: FromFrame = { type: 'hello' }
parent.postMessage(hello, '*')
