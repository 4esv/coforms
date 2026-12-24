// Issue #262, RT-4, S07, ADR 0009: the service worker of the interface. It
// keeps the app shell (the page, its modules, the generated client) and the
// GET reads the pages need to render (the session, a flow, an instance) in a
// cache, so a refresh without a connection shows the local state at once:
// the shell comes from the cache and the page restores the draft from the
// device's sealed copy. Writes never go through the cache: a POST reaches
// the server or fails, and the page's queue keeps it. Reads prefer the
// network and fall back to the cache, so a page online shows the server's
// state and a page offline shows the last one it saw, marked as such by the
// transport mode (A4).

const CACHE = 'coforms-shell-v1'
/** The one page of the interface: every screen address answers it (ADR 0025). */
const SHELL = `${self.location.origin}/.shell`
/** The lists that a screen starts with; a search or a later page is not kept. */
const LISTS = ['/api/v1/instances', '/api/v1/inbox', '/api/v1/flows', '/api/v1/notifications']

/** Whether a request is one the worker serves from the cache when offline. */
function cacheable(request) {
  if (request.method !== 'GET') return false
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return false
  // An old copy of a draft would read as another person's change of it (#294).
  if (url.pathname.endsWith('/draft')) return false
  if (url.pathname.startsWith('/api/v1/')) {
    return (
      url.pathname === '/api/v1/session' ||
      (LISTS.includes(url.pathname) &&
        !url.searchParams.has('q') &&
        !url.searchParams.has('cursor')) ||
      url.pathname.startsWith('/api/v1/flows/') ||
      url.pathname.startsWith('/api/v1/instances/')
    )
  }
  // The shell: the page and every module under /app/ and /client/, and the
  // worker itself. The realtime stream and the log are never cached.
  return true
}

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

/** The cache key of a request: the API read as it is, the shell by its path alone. */
function keyOf(url) {
  return url.pathname.startsWith('/api/v1/') ? url.href : url.origin + url.pathname
}

/** Who a kept session names, or undefined. */
async function personOf(response) {
  try {
    return (await response?.clone().json())?.principal?.id
  } catch {
    return undefined
  }
}

/**
 * Keep an answer for a time without a connection. The reads belong to the
 * person who made them (I11, I8): when the session ends or names another
 * person, all that the one before read goes first.
 */
async function keep(url, response) {
  const cache = await caches.open(CACHE)
  const session = url.pathname === '/api/v1/session'
  if (session && response.status < 500) {
    const before = await personOf(await cache.match(keyOf(url)))
    if (before !== undefined && before !== (await personOf(response))) {
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.startsWith('/api/')) await cache.delete(request)
      }
    }
  }
  if (!response.ok) return
  // The server says of a file that nobody keeps it (ADR 0031): a device that is
  // shared, or a redaction, must not leave a copy behind.
  if (/\bno-store\b/.test(response.headers.get('cache-control') ?? '')) return
  await cache.put(keyOf(url), response.clone())
  if (await isShell(url, response)) await cache.put(SHELL, response.clone())
}

/** Whether an answer is the page that shows every screen, and not one of the classic pages. */
async function isShell(url, response) {
  if (url.pathname.startsWith('/api/')) return false
  if (!(response.headers.get('content-type') ?? '').startsWith('text/html')) return false
  return (await response.clone().text()).includes('id="root"')
}

// The page names the resources it loaded before the worker controlled it
// (the document, its modules, the reads it rendered from), so the first
// refresh without a connection already finds them (RT-4). The page waits for
// the answer before it says it is available offline.
self.addEventListener('message', (event) => {
  const data = event.data
  if (typeof data !== 'object' || data === null || data.type !== 'cache') return
  const urls = Array.isArray(data.urls) ? data.urls : []
  event.waitUntil(
    (async () => {
      for (const entry of urls) {
        let url
        try {
          url = new URL(String(entry), self.location.origin)
        } catch {
          continue
        }
        const request = new Request(url.href, { credentials: 'include' })
        if (!cacheable(request)) continue
        try {
          await keep(url, await fetch(request))
        } catch {
          // Offline already: the cache keeps what it has.
        }
      }
      event.source?.postMessage({ type: 'cached' })
    })()
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (!cacheable(request)) return
  event.respondWith(
    (async () => {
      // The page URL carries the flow and the instance in its query; the
      // shell is one document, so the cached entry is keyed by path alone.
      const url = new URL(request.url)
      let response
      try {
        response = await fetch(request)
      } catch (error) {
        const cached = await (await caches.open(CACHE)).match(keyOf(url))
        if (cached !== undefined) return cached
        // A screen that was never opened here still has its page; its reads say what is missing.
        const page =
          request.mode === 'navigate' && !/^\/(api|classic|app)\//.test(url.pathname)
            ? await (await caches.open(CACHE)).match(SHELL)
            : undefined
        if (page !== undefined) return page
        throw error
      }
      // A device without room keeps nothing; the page still gets its answer.
      await keep(url, response).catch(() => undefined)
      return response
    })()
  )
})
