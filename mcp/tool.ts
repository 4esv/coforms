// AG-6: what a tool is, and how its result and its refusal reach the model.

import type { Api } from './api.js'
import type { JsonObject, ToolListing, ToolResult } from './protocol.js'

/** The result of a tool: a few sentences of CoForms, and the data beside them. */
export type Told = { readonly say: string; readonly data: JsonObject }

export type Tool = ToolListing & {
  /** What the key of an agent needs for it (AG-1). The server decides; this is for the documentation. */
  readonly needs: 'read' | 'build' | 'fill' | 'submit' | 'prepare'
  // biome-ignore lint/suspicious/noExplicitAny: each tool names the arguments that its own schema has let through.
  readonly run: (values: any, api: Api) => Promise<Told>
}

/** A tool that only reads. */
export const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const

/** Run one tool with what the model sent. */
export async function runTool(_tool: Tool, _values: JsonObject, _api: Api): Promise<ToolResult> {
  throw new Error('not implemented')
}
