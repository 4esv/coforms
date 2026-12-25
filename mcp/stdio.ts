// AG-6: the protocol over standard input and output, one message on each line.
// It answers in the order in which the calls end, and it writes nothing to the
// output that is no message.

import { answer, type Kit, NOT_JSON } from './protocol.js'

/** Answer every line until the input ends, and wait for what is still running. */
export async function serveLines(
  lines: AsyncIterable<string>,
  write: (line: string) => void,
  log: (fault: unknown) => void,
  kit: Kit
): Promise<void> {
  const running = new Map<unknown, Promise<void>>()
  // The client gave up on these calls, so nothing is sent for them any more.
  const cancelled = new Set<unknown>()
  for await (const line of lines) {
    if (line.trim() === '') continue
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      write(JSON.stringify(NOT_JSON.body))
      continue
    }
    const { id, method, params } = (message ?? {}) as {
      readonly id?: unknown
      readonly method?: unknown
      readonly params?: { readonly requestId?: unknown }
    }
    if (method === 'notifications/cancelled' && running.has(params?.requestId)) {
      cancelled.add(params?.requestId)
    }
    const work = answer(message, kit).then(({ body, fault }) => {
      if (fault !== undefined) log(fault)
      if (body !== undefined && !cancelled.delete(id)) write(JSON.stringify(body))
      running.delete(id)
    })
    if (id !== undefined) running.set(id, work)
  }
  await Promise.all(running.values())
}
