// Issue #295, DE-4: the flows of the demo organization, in the order it made them.

import { access_ } from './access.js'
import { contract } from './contract.js'
import { disclosure_ } from './disclosure.js'
import { exception_ } from './exception.js'
import { facilities } from './facilities.js'
import type { DemoFlow } from './parts.js'
import { position_ } from './position.js'
import { proposal_ } from './proposal.js'
import { purchase } from './purchase.js'
import { travel } from './travel.js'
import { vendor } from './vendor.js'

export const FLOWS = {
  purchase,
  vendor,
  travel,
  position: position_,
  access: access_,
  proposal: proposal_,
  disclosure: disclosure_,
  contract,
  facilities,
  exception: exception_,
} as const satisfies Readonly<Record<string, DemoFlow>>

export type FlowKey = keyof typeof FLOWS

export type { DemoFlow } from './parts.js'
