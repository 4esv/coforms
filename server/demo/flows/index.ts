// Issue #295, DE-4: the flows of the demo organization, in the order it made them.

import { equipment } from './equipment.js'
import { incident } from './incident.js'
import { leave } from './leave.js'
import type { DemoFlow } from './parts.js'
import { proposal } from './proposal.js'
import { purchase } from './purchase.js'
import { room } from './room.js'
import { travel } from './travel.js'

export const FLOWS = {
  travel,
  leave,
  equipment,
  proposal,
  purchase,
  incident,
  room,
} as const satisfies Readonly<Record<string, DemoFlow>>

export type FlowKey = keyof typeof FLOWS

export type { DemoFlow } from './parts.js'
