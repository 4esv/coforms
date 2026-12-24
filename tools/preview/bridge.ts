// The browser edition: one device (an iframe with its own cookies) talks to the
// server in the worker over a MessagePort. A fetch becomes a Request to the
// Hono app, and a WebSocket becomes a connection of the realtime hub. What a
// message holds is the type below; frame.ts is the other end.

import type { WebSocket } from 'ws'
import type { Hub } from '../../server/realtime.js'

export type FromDevice =
  | {
      readonly type: 'fetch'
      readonly id: number
      readonly url: string
      readonly method: string
      readonly headers: readonly (readonly [string, string])[]
      readonly body?: ArrayBuffer
    }
  | { readonly type: 'open' | 'close'; readonly id: number }
  | { readonly type: 'send'; readonly id: number; readonly data: string }

export type ToDevice =
  | {
      readonly type: 'response'
      readonly id: number
      readonly status: number
      readonly headers: readonly (readonly [string, string])[]
      readonly body: ArrayBuffer
    }
  | { readonly type: 'failed'; readonly id: number; readonly error: string }
  | { readonly type: 'opened'; readonly id: number }
  | { readonly type: 'closed'; readonly id: number; readonly code: number }
  | { readonly type: 'message'; readonly id: number; readonly data: string }

/** The end of a socket that the hub holds. */
type HubSocket = {
  readyState: number
  readonly OPEN: number
  readonly emit: (event: string, value?: unknown) => void
  readonly on: (event: string, listener: (value: unknown) => void) => void
  readonly send: (data: string) => void
  readonly close: (code?: number) => void
}

/** The cookies of one device; they outlive a reload of its iframe. */
export type Jar = Map<string, string>

/** Serve one load of a device. The answer closes what that load left open. */
export function serveDevice(
  port: MessagePort,
  jar: Jar,
  app: { readonly fetch: (request: Request) => Promise<Response> },
  hub: Hub,
  origin: string
): () => void {
  const sockets = new Map<number, HubSocket>()
  const post = (message: ToDevice, transfer: Transferable[] = []): void =>
    port.postMessage(message, transfer)

  const headersOf = (entries: readonly (readonly [string, string])[] = []): Headers => {
    const headers = new Headers(entries.map(([name, value]) => [name, value] as [string, string]))
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    if (cookie !== '') headers.set('cookie', cookie)
    return headers
  }

  /** Keep the cookies of an answer, as a browser does: an expired one goes. */
  const keep = (cookies: readonly string[]): void => {
    for (const cookie of cookies) {
      const [pair, ...attributes] = cookie.split(';')
      const at = pair.indexOf('=')
      const name = pair.slice(0, at).trim()
      if (attributes.some((each) => /^\s*max-age=0\s*$/i.test(each))) jar.delete(name)
      else jar.set(name, pair.slice(at + 1).trim())
    }
  }

  const answer = async (message: FromDevice & { type: 'fetch' }): Promise<void> => {
    try {
      const request = new Request(new URL(message.url, origin), {
        method: message.method,
        ...(message.body === undefined ? {} : { body: message.body }),
      })
      // A browser drops the Cookie header of a Request, so the headers are
      // set beside it, on the object that the server reads.
      const headers = headersOf(message.headers)
      // With its length named, the limit on a body does not make a new Request, which would lose them.
      if (message.body !== undefined) headers.set('content-length', String(message.body.byteLength))
      Object.defineProperty(request, 'headers', { value: headers })
      const response = await app.fetch(request)
      keep((response as { cookies?: readonly string[] }).cookies ?? [])
      const body = await response.arrayBuffer()
      post(
        {
          type: 'response',
          id: message.id,
          status: response.status,
          headers: [...response.headers],
          body,
        },
        [body]
      )
    } catch (error) {
      post({
        type: 'failed',
        id: message.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const open = async (id: number): Promise<void> => {
    const person = await hub
      .deps()
      .authenticate(headersOf())
      .catch(() => undefined)
    if (person === undefined) {
      post({ type: 'closed', id, code: 1006 })
      return
    }
    const listeners = new Map<string, ((value: unknown) => void)[]>()
    const socket: HubSocket = {
      readyState: 1,
      OPEN: 1,
      emit: (event, value) => {
        for (const listener of listeners.get(event) ?? []) listener(value)
      },
      on: (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener])
      },
      send: (data) => post({ type: 'message', id, data }),
      close: (code = 1000) => {
        if (socket.readyState !== 1) return
        socket.readyState = 3
        sockets.delete(id)
        socket.emit('close')
        post({ type: 'closed', id, code })
      },
    }
    sockets.set(id, socket)
    // SAFETY: the hub reads readyState, OPEN, send, close and on, all above.
    hub.connect(socket as unknown as WebSocket, person)
    post({ type: 'opened', id })
  }

  port.onmessage = (event: MessageEvent<FromDevice>) => {
    const message = event.data
    if (message.type === 'fetch') void answer(message)
    else if (message.type === 'open') void open(message.id)
    else if (message.type === 'send') sockets.get(message.id)?.emit('message', message.data)
    else sockets.get(message.id)?.close()
  }
  return () => {
    for (const socket of [...sockets.values()]) socket.close()
    port.close()
  }
}
