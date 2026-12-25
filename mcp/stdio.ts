// AG-6: the protocol over standard input and output, one message on each line.
// It answers in the order in which the calls end, and it writes nothing to the
// output that is no message.

import type { Kit } from './protocol.js'

/** Answer every line until the input ends, and wait for what is still running. */
export async function serveLines(
  _lines: AsyncIterable<string>,
  _write: (line: string) => void,
  _log: (fault: unknown) => void,
  _kit: Kit
): Promise<void> {
  throw new Error('not implemented')
}
