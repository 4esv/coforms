// AG-6, DX-3: `coforms mcp`. A client that starts programs, such as an editor,
// runs it and speaks the Model Context Protocol over its standard input and
// output. It calls a CoForms server with the key of an agent and holds nothing.

import { createInterface } from 'node:readline'
import type { Call } from '../mcp/api.js'
import { kitOf } from '../mcp/kit.js'
import { serveLines } from '../mcp/stdio.js'
import { newOperationId } from '../server/ids.js'
import { flowSchema, jsonOf } from '../server/mcp.js'
import { VERSION } from '../server/version.js'
import type { Args } from './args.js'
import { AGENT_KEY_ENV, serverOf } from './remote.js'

export async function runMcp(args: Args, env: NodeJS.ProcessEnv): Promise<number> {
  const key = env[AGENT_KEY_ENV]?.trim() ?? ''
  if (!key.startsWith('cfa_')) {
    throw new Error(
      `set ${AGENT_KEY_ENV} to the key of an agent, which starts with cfa_; a person makes one with coforms agent add`
    )
  }
  const server = serverOf(args.flags, env)
  if (server === undefined) {
    throw new Error('name the server with --server <url> or COFORMS_SERVER')
  }
  const call: Call = async (method, path, body) => {
    try {
      const response = await fetch(`${server}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: await jsonOf(response) }
    } catch {
      return { status: 503, body: { error: `${server} does not answer` } }
    }
  }
  // The output belongs to the protocol, so everything else goes to stderr.
  await serveLines(
    createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY }),
    (line) => process.stdout.write(`${line}\n`),
    (fault) => process.stderr.write(`coforms mcp: ${String(fault)}\n`),
    kitOf(
      { call, clock: () => Date.now(), ids: newOperationId, origin: server },
      VERSION,
      flowSchema()
    )
  )
  return 0
}
