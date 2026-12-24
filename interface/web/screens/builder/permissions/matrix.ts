// What each step shows and lets people change, as one table of fields against
// steps (FM-3). Pure, on the model that `edit` hands out.

import { fieldOf, lists, removeField, setListed } from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderModel,
  type BuilderStep,
  decidesTogether,
  NOTHING,
  splitList,
} from '../../../../app/builder/model.js'

export type Access = 'edit' | 'view' | 'hidden'
export const ACCESS: readonly { readonly value: Access; readonly label: string }[] = [
  { value: 'edit', label: 'Edit' },
  { value: 'view', label: 'View' },
  { value: 'hidden', label: 'Hidden' },
]

export interface FieldRow {
  readonly key: string
  readonly field: BuilderField
  /** The step that asks it first. */
  readonly step: string
}

/** Every field of the form once, under the step that asks it first. Text to read has no answer. */
export function fieldRows(model: BuilderModel): readonly FieldRow[] {
  const rows = new Map<string, FieldRow>()
  for (const step of model.steps) {
    for (const field of step.fields) {
      if (field.control === 'static' || rows.has(field.key)) continue
      rows.set(field.key, { key: field.key, field, step: step.key })
    }
  }
  return [...rows.values()]
}

/** What a step does with a field. A step that does not have the field shows nothing of it. */
export function accessOf(step: BuilderStep, key: string): Access {
  if (fieldOf(step, key) === undefined || !lists(step.visible, key)) return 'hidden'
  return !decidesTogether(step) && lists(step.editable, key) ? 'edit' : 'view'
}

/** Whether a step can let people change answers: not while several of them decide (AS-7). */
export const mayEditAt = (step: BuilderStep): boolean => !decidesTogether(step)

/** Change what a step does with a field. A field that the step does not have is copied to it first. */
export function setAccess(model: BuilderModel, stepKey: string, key: string, access: Access): void {
  const step = model.steps.find((entry) => entry.key === stepKey)
  if (step === undefined || accessOf(step, key) === access) return
  if (access === 'edit' && !mayEditAt(step)) return
  if (fieldOf(step, key) === undefined) {
    if (access === 'hidden') return
    const from = fieldRows(model).find((row) => row.key === key)?.field
    if (from === undefined) return
    // Both lists are written out first: an empty one means every field.
    const keys = step.fields.map((field) => field.key)
    if (step.editable.trim() === '') step.editable = keys.join(', ') || NOTHING
    if (step.visible.trim() !== '') step.visible = [...splitList(step.visible), key].join(', ')
    step.fields.push({ ...structuredClone(from), section: step.sections.at(-1)?.key ?? '' })
  }
  if (access === 'hidden') {
    const visible = setListed(step, step.visible, key, false)
    // The last field on the list stays there, so the field itself leaves the step.
    if (lists(visible, key)) removeField(step, key)
    else step.visible = visible
    return
  }
  if (!lists(step.visible, key)) step.visible = setListed(step, step.visible, key, true)
  const editable = step.fields
    .map((field) => field.key)
    .filter((entry) => (entry === key ? access === 'edit' : lists(step.editable, entry)))
  step.editable = editable.length === 0 ? NOTHING : editable.join(', ')
}
