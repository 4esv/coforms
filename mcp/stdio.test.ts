import { expect, test } from 'vitest'
import type { Kit } from './protocol.js'
import { serveLines } from './stdio.js'

// Issue #316, AG-6: one message on each line, and nothing else on the output.

const slow = Promise.withResolvers<void>()
const kit: Kit = {
  server: { name: 'coforms', title: 'CoForms', version: '1' },
  instructions: '',
  tools: ['slow', 'quick'].map((name) => ({
    name,
    title: name,
    description: name,
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  })),
  resources: [],
  prompts: [],
  callTool: async (name) => {
    if (name === 'slow') await slow.promise
    return { content: [{ type: 'text', text: `${name}\ndone` }] }
  },
}

const call = (id: number, name: string): string =>
  JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name } })

test.fails('#316 answers come as they are ready, one line each, and a cancelled call gets none', async () => {
  const written: string[] = []
  async function* lines(): AsyncGenerator<string> {
    yield call(1, 'slow')
    yield ''
    yield call(2, 'slow')
    yield call(3, 'quick')
    yield 'no json'
    yield JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    yield JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 2 },
    })
    slow.resolve()
  }
  const faults: unknown[] = []
  await serveLines(
    lines(),
    (line) => written.push(line),
    (fault) => faults.push(fault),
    kit
  )
  expect(written.every((line) => !line.includes('\n'))).toBe(true)
  const answers = written.map((line) => JSON.parse(line))
  expect(answers.map(({ id }) => id).filter((id) => id !== undefined)).toEqual([3, 1])
  expect(answers.find(({ id }) => id === undefined).error.code).toBe(-32700)
  expect(faults).toEqual([])
})
