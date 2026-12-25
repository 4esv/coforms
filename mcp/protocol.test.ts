import { expect, test } from 'vitest'
import { answer, CURRENT, EARLIER, type JsonObject, type Kit } from './protocol.js'

// Issue #316, AG-6, ADR 0036: the protocol by itself, against what the versions
// 2026-07-28, 2025-11-25 and 2025-06-18 of the specification ask of a server.

const kit: Kit = {
  server: { name: 'coforms', title: 'CoForms', version: '9.9.9' },
  instructions: 'Read first.',
  tools: [
    {
      name: 'echo',
      title: 'Echo',
      description: 'Says it again.',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
  ],
  resources: [
    {
      uri: 'coforms://guide/ümlaut',
      name: 'guide',
      title: 'Guide',
      description: 'A guide.',
      mimeType: 'text/markdown',
      text: '# Guide',
    },
  ],
  prompts: [
    {
      name: 'greet',
      title: 'Greet',
      description: 'Greets.',
      arguments: [{ name: 'who', description: 'Whom.', required: true }],
      text: ({ who }) => `Hello ${who}`,
    },
  ],
  callTool: async (_, values) => {
    if (values.fail === true) throw new Error('the secret reason')
    return { content: [{ type: 'text', text: JSON.stringify(values) }], structuredContent: values }
  },
}

const meta = {
  'io.modelcontextprotocol/protocolVersion': CURRENT,
  'io.modelcontextprotocol/clientCapabilities': {},
}
const ask = (method: string, params: JsonObject = {}): JsonObject => ({
  jsonrpc: '2.0',
  id: 1,
  method,
  params,
})
const now = (method: string, params: JsonObject = {}): JsonObject =>
  ask(method, { ...params, _meta: meta })
const headers =
  (values: Readonly<Record<string, string>>) =>
  (name: string): string | undefined =>
    values[name]
const current = (method: string, name?: string) =>
  headers({
    'mcp-protocol-version': CURRENT,
    'mcp-method': method,
    ...(name === undefined ? {} : { 'mcp-name': name }),
  })

/** Post as the current version asks, headers included. */
const post = (method: string, params: JsonObject = {}, name?: string) =>
  answer(now(method, params), kit, current(method, name))

const code = (reply: { readonly body?: JsonObject }): unknown =>
  (reply.body?.error as JsonObject | undefined)?.code

test('#316 the current version needs no handshake, and each result says what it is', async () => {
  const found = await post('server/discover')
  expect(found).toMatchObject({
    status: 200,
    body: {
      id: 1,
      result: {
        resultType: 'complete',
        supportedVersions: [CURRENT],
        capabilities: { tools: {}, resources: {}, prompts: {} },
        instructions: 'Read first.',
        cacheScope: 'public',
        _meta: { 'io.modelcontextprotocol/serverInfo': kit.server },
      },
    },
  })
  for (const method of [
    'tools/list',
    'resources/list',
    'resources/templates/list',
    'prompts/list',
  ]) {
    const { status, body } = await post(method)
    expect(status).toBe(200)
    expect(body?.result, method).toMatchObject({
      resultType: 'complete',
      ttlMs: expect.any(Number),
      cacheScope: 'public',
    })
  }
  expect(
    (await post('tools/call', { name: 'echo', arguments: { a: 1 } }, 'echo')).body?.result
  ).toEqual({
    resultType: 'complete',
    content: [{ type: 'text', text: '{"a":1}' }],
    structuredContent: { a: 1 },
    _meta: { 'io.modelcontextprotocol/serverInfo': kit.server },
  })
})

test('#316 a list never holds the text behind it, and a read gives it', async () => {
  const uri = 'coforms://guide/ümlaut'
  expect(JSON.stringify((await post('resources/list')).body)).not.toContain('# Guide')
  const encoded = `=?base64?${Buffer.from(uri).toString('base64')}?=`
  expect((await post('resources/read', { uri }, encoded)).body?.result).toMatchObject({
    contents: [{ uri, mimeType: 'text/markdown', text: '# Guide' }],
    cacheScope: 'public',
  })
  expect(
    (await post('prompts/get', { name: 'greet', arguments: { who: 'Ana' } }, 'greet')).body?.result
  ).toMatchObject({ messages: [{ role: 'user', content: { type: 'text', text: 'Hello Ana' } }] })
  expect(code(await post('prompts/get', { name: 'greet' }, 'greet'))).toBe(-32602)
})

test('#316 the headers repeat the body, or the request is refused with 400 and -32020', async () => {
  const body = now('tools/call', { name: 'echo' })
  const right = {
    'mcp-protocol-version': CURRENT,
    'mcp-method': 'tools/call',
    'mcp-name': 'echo',
  }
  for (const wrong of [
    { 'mcp-protocol-version': '2025-11-25' },
    { 'mcp-protocol-version': undefined },
    { 'mcp-method': 'tools/list' },
    { 'mcp-method': undefined },
    { 'mcp-name': 'other' },
    { 'mcp-name': 'ECHO' },
    { 'mcp-name': undefined },
  ]) {
    const given = Object.fromEntries(
      Object.entries({ ...right, ...wrong }).filter(([, value]) => value !== undefined)
    ) as Record<string, string>
    const reply = await answer(body, kit, headers(given))
    expect([reply.status, code(reply)], JSON.stringify(wrong)).toEqual([400, -32020])
    expect(reply.body?.id).toBe(1)
  }
  // Over a stream there are no headers to compare.
  expect((await answer(body, kit)).status).toBe(200)
})

test('#316 an unknown version, a missing field and an unknown method each have their own answer', async () => {
  const versioned = (version: string) =>
    ask('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': version } })
  const old = await answer(
    versioned('1900-01-01'),
    kit,
    headers({ 'mcp-protocol-version': '1900-01-01', 'mcp-method': 'tools/list' })
  )
  expect(old).toMatchObject({
    status: 400,
    body: {
      error: {
        code: -32022,
        data: { requested: '1900-01-01', supported: [CURRENT, ...EARLIER] },
      },
    },
  })
  const bare = { 'io.modelcontextprotocol/protocolVersion': CURRENT }
  const without = await answer(ask('tools/list', { _meta: bare }), kit, current('tools/list'))
  expect([without.status, code(without)]).toEqual([400, -32602])
  const noMeta = await answer(ask('tools/list'), kit, current('tools/list'))
  expect([noMeta.status, code(noMeta)]).toEqual([400, -32602])
  for (const method of [
    'initialize',
    'ping',
    'subscriptions/listen',
    'logging/setLevel',
    'constructor',
  ]) {
    const unknown = await post(method)
    expect([unknown.status, code(unknown)], method).toEqual([404, -32601])
  }
  for (const reply of [
    await post('tools/call', { name: 'nope' }, 'nope'),
    await post('resources/read', { uri: 'file:///etc/passwd' }, 'file:///etc/passwd'),
    await post('tools/list', { cursor: 'x' }),
  ]) {
    expect([reply.status, code(reply)]).toEqual([200, -32602])
  }
})

test('#316 an earlier client opens with initialize and gets the shape that it knows', async () => {
  for (const version of EARLIER) {
    const header = headers({ 'mcp-protocol-version': version })
    const opened = await answer(
      ask('initialize', { protocolVersion: version, capabilities: {}, clientInfo: {} }),
      kit,
      headers({})
    )
    expect(opened.body?.result).toEqual({
      protocolVersion: version,
      capabilities: { tools: {}, resources: {}, prompts: {} },
      serverInfo: kit.server,
      instructions: 'Read first.',
    })
    expect(
      await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, kit, header)
    ).toEqual({ status: 202 })
    const listed = await answer(ask('tools/list'), kit, header)
    expect(listed.body?.result).toEqual({ tools: kit.tools })
    expect((await answer(ask('ping'), kit, header)).body?.result).toEqual({})
    // Any other status than 200 would look like a broken connection to it.
    const unknown = await answer(ask('server/discover'), kit, header)
    expect([unknown.status, code(unknown)]).toEqual([200, -32601])
    const absent = await answer(ask('resources/read', { uri: 'x' }), kit, header)
    expect([absent.status, code(absent)]).toEqual([200, -32002])
  }
  const other = await answer(ask('initialize', { protocolVersion: '2024-11-05' }), kit, headers({}))
  expect(other.body?.result).toMatchObject({ protocolVersion: '2025-11-25' })
  // Over a stream a client that probes for the current version falls back on this answer.
  expect(code(await answer(ask('server/discover'), kit))).toBe(-32601)
})

test('#316 a request without a version, or of a version that nobody serves, is refused', async () => {
  const none = await answer(ask('tools/list'), kit, headers({}))
  expect([none.status, code(none)]).toEqual([400, -32020])
  const early = await answer(
    ask('tools/list'),
    kit,
    headers({ 'mcp-protocol-version': '2025-03-26' })
  )
  expect([early.status, code(early)]).toEqual([400, -32022])
})

test('#316 what is no request gets 400, and a fault of the server says nothing of its reason', async () => {
  for (const wrong of [
    null,
    7,
    'x',
    {},
    { jsonrpc: '1.0', id: 1, method: 'ping' },
    [now('tools/list')],
  ]) {
    const reply = await answer(wrong, kit, current('tools/list'))
    expect([reply.status, code(reply)], JSON.stringify(wrong)).toEqual([400, -32600])
  }
  for (const id of [null, 1.5, {}, true]) {
    expect(code(await answer({ ...now('tools/list'), id }, kit))).toBe(-32600)
  }
  expect(code(await answer({ jsonrpc: '2.0', id: 1, method: 'ping', params: [] }, kit))).toBe(
    -32602
  )
  const failed = await post('tools/call', { name: 'echo', arguments: { fail: true } }, 'echo')
  expect([failed.status, code(failed)]).toEqual([500, -32603])
  expect(JSON.stringify(failed.body)).not.toContain('secret')
  expect(failed.fault).toBeInstanceOf(Error)
})

test('#316 a value in the place of a text is told to the client, and is no fault', async () => {
  // A plain object with this member breaks whoever turns it into a text.
  const odd = { toString: 1 }
  const header = headers({ 'mcp-protocol-version': EARLIER[0] })
  const prompt = kit.prompts[0]?.name
  const given = Object.fromEntries((kit.prompts[0]?.arguments ?? []).map(({ name }) => [name, odd]))
  for (const [method, params] of [
    ['tools/call', { name: odd }],
    ['prompts/get', { name: odd }],
    ['prompts/get', { name: prompt, arguments: { ...given, other: odd } }],
  ] as const) {
    const reply = await answer(ask(method, params), kit, header)
    expect([reply.status, code(reply)], method).toEqual([200, -32602])
  }
  const wrong = { _meta: { 'io.modelcontextprotocol/protocolVersion': odd } }
  expect(code(await answer(ask('tools/list', wrong), kit, current('tools/list')))).toBe(-32020)
})
