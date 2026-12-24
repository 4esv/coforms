// Issue #290, WF-2: what the read says about the outcomes of a step and about
// an end that an outcome made. A server that knows neither sends neither, and
// the page then shows what it always did.

import type { InstanceView } from '../../client/client.js'
import { humanize } from '../format.js'

/** How an outcome ended the submission. */
export interface Ending {
  readonly result: string
  readonly step: string
  readonly by?: string
  readonly comment?: string
}

interface Leads {
  readonly to?: string
  readonly comment?: string
}

type More = {
  readonly ended?: Ending
  readonly transitions?: Readonly<Record<string, Leads>>
}

export const endingOf = (view: InstanceView): Ending | undefined => (view as More).ended

/** The result of an end, as people read it. */
export const resultLabel = (result: string): string =>
  result === 'rejected' ? 'Rejected' : humanize(result)

/** Whether a completion of this step takes a comment with it. */
export const takesComment = (view: InstanceView): boolean =>
  view.canDecide || (view as More).transitions !== undefined

/** Whether the engine will ask for a comment with an outcome (WF-2, WF-3). */
export function needsComment(view: InstanceView, outcome: string): boolean {
  const leads = (view as More).transitions?.[outcome]
  return (
    leads?.comment === 'required' ||
    (leads?.to !== undefined && view.previousSteps.includes(leads.to))
  )
}
