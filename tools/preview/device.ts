// The browser edition: the start of one device. The page answers `hello` with a
// port, an address and perhaps a person to be; then the interface starts as it
// does from interface/web/index.html.

import {
  connect,
  type FromFrame,
  hearStored,
  install,
  type Start,
  fetch as send,
  type ToFrame,
  travel,
} from './frame.js'

const tell = (message: FromFrame): void => parent.postMessage(message, '*')

// The code of the interface loads while the server starts, and runs when its person is known.
// @ts-expect-error: the build answers this module with the libraries of interface/web/main.tsx
void import('virtual:libraries')

addEventListener('message', async (event: MessageEvent<Start | ToFrame>) => {
  if (event.source !== parent) return
  const message = event.data
  if (message.type === 'travel') travel(message.url)
  else if (message.type === 'stored') hearStored(message.key, message.value)
  if (message.type !== 'start') return
  install()
  connect(message, event.ports[0])
  if (message.principal !== undefined) await become(message.principal)
  watch()
  // @ts-expect-error: the build answers this module with interface/web/main.tsx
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

/** Say when the first screen shows, and what the title of the document is. */
function watch(): void {
  let shown = false
  let title = document.title
  new MutationObserver(() => {
    if (!shown && document.querySelector('h1') !== null) {
      shown = true
      // A moment for the first drawing. WebKit asks a covered frame for no animation frame.
      setTimeout(() => tell({ type: 'shown' }), 30)
    }
    if (document.title === title) return
    title = document.title
    tell({ type: 'title', title })
  }).observe(document, { childList: true, subtree: true, characterData: true })
}

tell({ type: 'hello' })
