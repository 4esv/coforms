// AG-6, ADR 0036: everything that CoForms offers over the Model Context Protocol.

import type { Ground } from './api.js'
import type { Kit } from './protocol.js'
import type { Tool } from './tool.js'

/** The tools, in the order that a list shows them. */
export const TOOLS: readonly Tool[] = []

/** Put the kit together for one caller. */
export function kitOf(_ground: Ground, _version: string, _schema: string): Kit {
  throw new Error('not implemented')
}
