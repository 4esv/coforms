// FM-3: a new field and the steps after the one that asks it. A step that
// shows every answer so far shows the new one too, to read: nobody approves a
// request without what was added to it. A step that leaves an answer out was
// set that way by a person, and stays as it is. Pure.

import { fieldOf } from '../../../../app/builder/edits.js'
import type { BuilderModel } from '../../../../app/builder/model.js'
import { accessOf, earlierFields, homeOf, setAccess } from '../state/shared.js'

/** What a later step has no use for: a text to read, and a mark that belongs to one step. */
const STAYS: ReadonlySet<string> = new Set(['static', 'signature'])

/** The steps after one that show every answer asked up to it. Read it before the field is added. */
export function showsAll(model: BuilderModel, stepKey: string): readonly string[] {
  const at = model.steps.findIndex((step) => step.key === stepKey)
  const next = model.steps[at + 1]
  if (at === -1 || next === undefined) return []
  const asked = earlierFields(model, next.key)
    .flatMap((entry) => entry.fields)
    .filter((field) => !STAYS.has(field.control))
  return model.steps
    .slice(at + 1)
    .filter((step) => asked.every((field) => accessOf(step, field.key) !== 'hidden'))
    .map((step) => step.key)
}

/** Show new fields to those steps, to read. */
export function showTo(
  model: BuilderModel,
  steps: readonly string[],
  keys: readonly string[]
): void {
  for (const key of keys) {
    const field = fieldOf(homeOf(model, key), key)
    if (field === undefined || STAYS.has(field.control)) continue
    for (const step of steps) setAccess(model, step, key, 'read')
  }
}

/** How many of the steps after the one that asks a field do not show it. */
export function hiddenLater(model: BuilderModel, key: string): number {
  const home = homeOf(model, key)
  if (home === undefined) return 0
  return model.steps
    .slice(model.steps.indexOf(home) + 1)
    .filter((step) => accessOf(step, key) === 'hidden').length
}
