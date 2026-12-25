// AG-6, ADR 0036: the Model Context Protocol, as far as CoForms speaks it.
//
// A pure function from one message to one answer: it reads no socket, no clock
// and no state, so the HTTP route and the standard streams share it. Two eras
// are served. The version of 2026-07-28 has no handshake: every request says its
// version, and on HTTP three headers repeat what the body says. The versions
// before it open with `initialize`. CoForms never asks its client for anything
// and never sends a message by itself, so there is no session and no stream.

/** The version with a request that stands on its own. */
export const CURRENT = '2026-07-28'
/** The versions that open with `initialize`, the newest first. */
export const EARLIER = ['2025-11-25', '2025-06-18'] as const

const META = 'io.modelcontextprotocol/'

/** What a client may keep: these answers change with a release of CoForms and hold nothing of a person. */
const CACHE = { ttlMs: 3_600_000, cacheScope: 'public' } as const

export type JsonObject = Readonly<Record<string, unknown>>

/** What a tool says of itself (`tools/list`). */
export type ToolListing = {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly inputSchema: JsonObject
  readonly outputSchema: JsonObject
  readonly annotations: {
    readonly readOnlyHint: boolean
    readonly destructiveHint: boolean
    readonly idempotentHint: boolean
    readonly openWorldHint: boolean
  }
}

export type ToolResult = {
  readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  readonly structuredContent?: JsonObject
  readonly isError?: true
}

export type ResourceListing = {
  readonly uri: string
  readonly name: string
  readonly title: string
  readonly description: string
  readonly mimeType: string
}

export type PromptListing = {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly arguments?: readonly {
    readonly name: string
    readonly description: string
    readonly required: boolean
  }[]
}

/** What the protocol serves. The tools, the resources and the prompts are the same on every transport. */
export type Kit = {
  readonly server: { readonly name: string; readonly title: string; readonly version: string }
  readonly instructions: string
  readonly tools: readonly ToolListing[]
  readonly resources: readonly (ResourceListing & { readonly text: string })[]
  readonly prompts: readonly (PromptListing & {
    readonly text: (values: Readonly<Record<string, string>>) => string
  })[]
  /** Run a tool of the list. It gives a refusal as a result and throws only for a fault of its own. */
  readonly callTool: (name: string, values: JsonObject) => Promise<ToolResult>
}

/** The answer to one message. Without a body there is nothing to say, as to a notification. */
export type Reply = {
  readonly status: number
  readonly body?: JsonObject
  /** What went wrong inside, for the log of the operator. The client reads none of it. */
  readonly fault?: unknown
}

/** A failure that the protocol has a code for. `status` is what HTTP says beside it. */
class ProtocolError extends Error {
  readonly code: number
  readonly status: number
  readonly data: JsonObject | undefined
  constructor(code: number, message: string, status: number, data?: JsonObject) {
    super(message)
    this.code = code
    this.status = status
    this.data = data
  }
}

const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INTERNAL_ERROR = -32603
const RESOURCE_NOT_FOUND_BEFORE = -32002
const HEADER_MISMATCH = -32020
const UNSUPPORTED_VERSION = -32022

/** The answer to a body that is no JSON. */
export const NOT_JSON: Reply = {
  status: 400,
  body: { jsonrpc: '2.0', error: { code: -32700, message: 'The body is not valid JSON' } },
}

/**
 * Answer one message. `header` reads the headers of an HTTP request; without it
 * the message came over a stream, which has none.
 */
export async function answer(
  message: unknown,
  kit: Kit,
  header?: (name: string) => string | undefined
): Promise<Reply> {
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    const text = Array.isArray(message)
      ? 'Send one message in each request; a list of messages is not served'
      : 'The body is not a JSON-RPC 2.0 request'
    return { status: 400, body: failure(undefined, INVALID_REQUEST, text) }
  }
  const { id, method } = message
  // Nothing that a client announces changes what CoForms does.
  if (id === undefined) return { status: 202 }
  if (typeof id !== 'string' && !Number.isInteger(id)) {
    return {
      status: 400,
      body: failure(undefined, INVALID_REQUEST, 'The id is a text or a whole number'),
    }
  }
  try {
    const { params = {} } = message
    if (!isObject(params)) throw new ProtocolError(INVALID_PARAMS, 'params is an object', 400)
    const current = eraOf(method, params, header)
    const result = await (current ? serveCurrent : serveEarlier)(method, params, kit)
    return { status: 200, body: { jsonrpc: '2.0', id, result } }
  } catch (error) {
    if (!(error instanceof ProtocolError)) {
      const body = failure(id, INTERNAL_ERROR, 'CoForms could not answer')
      return { status: 500, body, fault: error }
    }
    return { status: error.status, body: failure(id, error.code, error.message, error.data) }
  }
}

function failure(id: unknown, code: number, message: string, data?: JsonObject): JsonObject {
  return {
    jsonrpc: '2.0',
    ...(id === undefined ? {} : { id }),
    error: { code, message, ...(data === undefined ? {} : { data }) },
  }
}

/** Whether a request is of the current version, and not of one that opens with `initialize`. */
function eraOf(
  method: string,
  params: JsonObject,
  header: ((name: string) => string | undefined) | undefined
): boolean {
  const meta = isObject(params._meta) ? params._meta : {}
  const inBody = meta[`${META}protocolVersion`]
  const inHeader = header?.('mcp-protocol-version')
  if (inBody === undefined) {
    if (method === 'initialize') return false
    if (header === undefined || EARLIER.some((version) => version === inHeader)) return false
    if (inHeader === undefined) {
      throw new ProtocolError(HEADER_MISMATCH, 'The header MCP-Protocol-Version is missing', 400)
    }
    if (inHeader !== CURRENT) throw unsupported(inHeader)
    throw missing('protocolVersion')
  }
  if (header !== undefined && inHeader !== inBody) {
    throw mismatch('MCP-Protocol-Version', inHeader, inBody)
  }
  if (inBody !== CURRENT) throw unsupported(inBody)
  if (!isObject(meta[`${META}clientCapabilities`])) throw missing('clientCapabilities')
  if (header !== undefined) checkHeaders(method, params, header)
  return true
}

const missing = (key: string): ProtocolError =>
  new ProtocolError(INVALID_PARAMS, `params._meta has no ${META}${key}`, 400)

const unsupported = (requested: unknown): ProtocolError =>
  new ProtocolError(UNSUPPORTED_VERSION, 'Unsupported protocol version', 400, {
    supported: [CURRENT, ...EARLIER],
    requested,
  })

const mismatch = (name: string, inHeader: string | undefined, inBody: unknown): ProtocolError =>
  new ProtocolError(
    HEADER_MISMATCH,
    inHeader === undefined
      ? `The header ${name} is missing`
      : `Header mismatch: ${name} says '${inHeader}' and the body says '${shown(inBody)}'`,
    400
  )

/** The parameter that the header Mcp-Name repeats, by method. */
const NAMED: Readonly<Record<string, string>> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
}

/** A gateway decides by the headers and CoForms by the body, so the two may not differ. */
function checkHeaders(
  method: string,
  params: JsonObject,
  header: (name: string) => string | undefined
): void {
  const said = header('mcp-method')
  if (said !== method) throw mismatch('Mcp-Method', said, method)
  const key = Object.hasOwn(NAMED, method) ? NAMED[method] : undefined
  if (key === undefined) return
  const name = decoded(header('mcp-name'))
  if (name !== params[key]) throw mismatch('Mcp-Name', name, params[key])
}

/** A header value; one that plain ASCII cannot hold comes as `=?base64?...?=`. */
function decoded(value: string | undefined): string | undefined {
  const encoded = value === undefined ? undefined : /^=\?base64\?(.*)\?=$/.exec(value)?.[1]
  return encoded === undefined ? value : Buffer.from(encoded, 'base64').toString('utf8')
}

const capabilities = { tools: {}, resources: {}, prompts: {} }

async function serveCurrent(method: string, params: JsonObject, kit: Kit): Promise<JsonObject> {
  const result =
    method === 'server/discover'
      ? {
          // The ones that a request which stands on its own may name.
          supportedVersions: [CURRENT],
          capabilities,
          instructions: kit.instructions,
          ...CACHE,
        }
      : await serve(method, params, kit)
  if (result === undefined) throw unknownMethod(method, 404)
  return {
    resultType: 'complete',
    ...result,
    ...(CACHED.has(method) ? CACHE : {}),
    _meta: { [`${META}serverInfo`]: kit.server },
  }
}

const CACHED: ReadonlySet<string> = new Set([
  'tools/list',
  'resources/list',
  'resources/templates/list',
  'resources/read',
  'prompts/list',
])

/** An earlier client takes any status but 200 for a broken connection, so its errors come with 200. */
async function serveEarlier(method: string, params: JsonObject, kit: Kit): Promise<JsonObject> {
  if (method === 'ping') return {}
  if (method === 'initialize') {
    const asked = EARLIER.find((version) => version === params.protocolVersion)
    return {
      protocolVersion: asked ?? EARLIER[0],
      capabilities,
      serverInfo: kit.server,
      instructions: kit.instructions,
    }
  }
  try {
    const result = await serve(method, params, kit)
    if (result === undefined) throw unknownMethod(method, 200)
    return result
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error
    const code = error.data?.uri === undefined ? error.code : RESOURCE_NOT_FOUND_BEFORE
    throw new ProtocolError(code, error.message, 200, error.data)
  }
}

const unknownMethod = (method: string, status: number): ProtocolError =>
  new ProtocolError(METHOD_NOT_FOUND, `Method not found: ${method}`, status)

/** The methods that both eras have. */
async function serve(
  method: string,
  params: JsonObject,
  kit: Kit
): Promise<JsonObject | undefined> {
  switch (method) {
    case 'tools/list':
      return { tools: whole(params, kit.tools) }
    case 'resources/list':
      return { resources: whole(params, kit.resources).map(({ text: _, ...listing }) => listing) }
    case 'resources/templates/list':
      return { resourceTemplates: whole(params, []) }
    case 'prompts/list':
      return { prompts: whole(params, kit.prompts).map(({ text: _, ...listing }) => listing) }
    case 'tools/call': {
      const { name, arguments: values = {} } = params
      if (typeof name !== 'string' || !kit.tools.some((tool) => tool.name === name)) {
        throw new ProtocolError(INVALID_PARAMS, `Unknown tool: ${shown(name)}`, 200)
      }
      if (!isObject(values)) throw new ProtocolError(INVALID_PARAMS, 'arguments is an object', 200)
      return kit.callTool(name, values)
    }
    case 'resources/read': {
      const { uri } = params
      const found = kit.resources.find((resource) => resource.uri === uri)
      if (found === undefined) {
        throw new ProtocolError(INVALID_PARAMS, 'Resource not found', 200, { uri })
      }
      return { contents: [{ uri, mimeType: found.mimeType, text: found.text }] }
    }
    case 'prompts/get': {
      const { name, arguments: values = {} } = params
      const prompt = kit.prompts.find((one) => one.name === name)
      if (prompt === undefined) {
        throw new ProtocolError(INVALID_PARAMS, `Unknown prompt: ${shown(name)}`, 200)
      }
      const given = isObject(values) ? values : {}
      const absent = prompt.arguments?.find((one) => one.required && !given[one.name])
      if (absent !== undefined) {
        throw new ProtocolError(INVALID_PARAMS, `The argument ${absent.name} is missing`, 200)
      }
      const texts = Object.entries(given).flatMap(([key, value]) =>
        typeof value === 'string' ? [[key, value]] : []
      )
      if (texts.length < Object.keys(given).length) {
        throw new ProtocolError(INVALID_PARAMS, 'Each argument of a prompt is a text', 200)
      }
      const text = prompt.text(Object.fromEntries(texts))
      return {
        description: prompt.description,
        messages: [{ role: 'user', content: { type: 'text', text } }],
      }
    }
    default:
      return undefined
  }
}

/** Every list fits on one page, so no cursor was ever given out. */
function whole<Item>(params: JsonObject, items: readonly Item[]): readonly Item[] {
  if (params.cursor === undefined) return items
  throw new ProtocolError(INVALID_PARAMS, 'There is no page with this cursor', 200)
}

/** What a client sent in the place of a text; an object can break when it is turned into one. */
const shown = (value: unknown): string =>
  typeof value === 'string' ? value : String(JSON.stringify(value))

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
