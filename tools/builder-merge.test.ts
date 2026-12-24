import { expect, test } from 'vitest'
import type { FlowDefinition } from '../engine/definition.js'
import { mergeDefinitions } from '../engine/merge.js'
import {
  type Definition,
  mergeThree,
  withOrder,
  withValue,
} from '../interface/app/builder/merge.js'

// Issue #294, DF-3, S03, I12: the interface may not import the engine, so the
// builder has a merge of its own. This test holds the two against each other:
// they name the same conflicts, and give the same draft where there is none.

const start: Definition = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'summary', control: 'text', label: 'Summary' },
        { key: 'reason', control: 'text', label: 'Reason' },
      ],
      outcomes: ['submit'],
    },
    { key: 'chair', targets: [{ user: 'lee' }], outcomes: ['approve'] },
  ],
}
const LABEL = '/steps/request/fields/summary/label'
const REASON = '/steps/request/fields/reason/label'

test('#294 the client merge agrees with the engine on every place that is not in conflict', () => {
  const edits: readonly Definition[] = [
    withValue(start, LABEL, 'Course'),
    withValue(start, REASON, 'Why'),
    withValue(start, '/undoHours', 24),
    withValue(start, '/steps/chair', undefined),
    withValue(start, '/steps/chair/skipWhen', { '<=': [{ var: 'summary' }, 2] }),
    withValue(start, '/steps/request/fields/extra', { key: 'extra', control: 'text' }),
    withOrder(start, '/steps', ['chair', 'request']),
    withOrder(start, '/steps/request/fields', ['reason', 'summary']),
  ]
  const typed = (value: Definition): FlowDefinition => value as unknown as FlowDefinition
  for (const mine of edits) {
    for (const theirs of edits) {
      const engine = mergeDefinitions(typed(start), typed(mine), typed(theirs))
      const client = mergeThree(start, mine, theirs)
      expect(client.conflicts.map((conflict) => conflict.path)).toEqual(
        engine.conflicts.map((conflict) => conflict.path)
      )
      if (engine.definition !== undefined) expect(client.definition).toEqual(engine.definition)
    }
  }
})
