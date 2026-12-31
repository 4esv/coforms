// AG-6: what a tool is, and how its result and its refusal reach the model.

import { type Api, ApiRefusal, Refusal } from './api.js'
import type { JsonObject, ToolListing, ToolResult } from './protocol.js'
import { mistakesOf } from './schema.js'
import { DATA_NOTE, FORM_NOTE } from './words.js'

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

/** A tool that adds something, or writes over a draft of its own person. */
export const ADDS = { ...READS, readOnlyHint: false, idempotentHint: false } as const

/** A tool that replaces what others may have written, or sends something on its way. A careful client asks first. */
export const REPLACES = { ...ADDS, destructiveHint: true } as const

/** Run one tool with what the model sent. A refusal is a result, so that the model reads it and corrects itself. */
export async function runTool(tool: Tool, values: JsonObject, api: Api): Promise<ToolResult> {
  const mistakes = mistakesOf(tool.inputSchema, values)
  if (mistakes.length > 0) {
    return refused(`Nothing was done. ${mistakes.map((mistake) => `${ended(mistake)}`).join(' ')}`)
  }
  try {
    const { say, data } = await tool.run(values, api)
    const notes = [
      ...(holds(data, ['writtenByPeople']) ? [DATA_NOTE] : []),
      ...(holds(data, ['description', 'help']) ? [FORM_NOTE] : []),
    ]
    const summary = [say, ...notes].join('\n\n')
    return {
      // Some clients show a model the text alone, and others the structured part
      // alone, so each holds everything. The cost is on the wire.
      content: [
        { type: 'text', text: summary },
        { type: 'text', text: JSON.stringify(data) },
      ],
      structuredContent: { summary, ...data },
    }
  } catch (error) {
    // The change landed and only the reading after it failed, so to repeat it would make two.
    if (error instanceof ApiRefusal && api.wrote) return refused(WRITTEN)
    if (error instanceof Refusal) return refused(error.message)
    throw error
  }
}

const WRITTEN =
  'The change was made, and CoForms could not say more about it now. Do not repeat the call. Read it again in a minute, with find_requests or read_form.'

const ended = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`)

const refused = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
})

/** Whether an answer has one of these keys, at any depth. */
function holds(value: unknown, keys: readonly string[]): boolean {
  if (Array.isArray(value)) return value.some((entry) => holds(entry, keys))
  if (typeof value !== 'object' || value === null) return false
  return (
    keys.some((key) => Object.hasOwn(value, key)) ||
    Object.values(value).some((entry) => holds(entry, keys))
  )
}
