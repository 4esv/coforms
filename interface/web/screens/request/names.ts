// What a step and an outcome are called: the words of the form, else the key
// in words (DF-1). Pure.

import type { InstanceView } from '../../../client/client.js'
import { humanize, outcomeVerb } from '../../lib/words.js'

export const stepName = (view: Pick<InstanceView, 'tracker'>, key: string): string =>
  view.tracker.find((entry) => entry.key === key)?.label ?? humanize(key)

export const outcomeName = (view: Pick<InstanceView, 'outcomeLabels'>, outcome: string): string =>
  view.outcomeLabels?.[outcome] ?? outcomeVerb(outcome)
