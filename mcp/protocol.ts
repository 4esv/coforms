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

/** The answer to a body that is no JSON. */
export const NOT_JSON: Reply = { status: 400 }

/** Answer one message. */
export async function answer(
  _message: unknown,
  _kit: Kit,
  _header?: (name: string) => string | undefined
): Promise<Reply> {
  throw new Error('not implemented')
}
