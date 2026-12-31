// ID-7: what a server on the demo directory says about itself. It has no
// passwords, so nobody may take it for an installation that keeps people apart.

import { Badge } from '@astryxdesign/core/Badge'
import type { ReactNode } from 'react'

export const ANYONE = 'Anyone who can open this server can act as anyone in it.'

export function EvaluationBadge(): ReactNode {
  return <Badge variant="neutral" label="Evaluation" />
}
