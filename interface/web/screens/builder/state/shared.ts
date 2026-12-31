// FM-3: a field and its copies. A later step that shows an answer of an earlier
// one holds a copy of the field with the same key, so an edit of the field goes
// to every copy, and "who sees it, who may change it" is one choice for each
// step. Pure, on the model that `edit` hands out.

import {
  fieldOf,
  fieldsInOrder,
  lists,
  readsOf,
  removeField,
  renameField,
  setListed,
  stepName,
  stepOf,
} from '../../../../app/builder/edits.js'
import { isRecord } from '../../../../app/builder/merge.js'
import {
  type BuilderField,
  type BuilderModel,
  type BuilderStep,
  decidesTogether,
  NOTHING,
  splitList,
  targetsOfStep,
} from '../../../../app/builder/model.js'
import { nameOfPart } from '../../../../app/builder/parts.js'
import { fieldsInSection } from './sections.js'

export type Access = 'hidden' | 'read' | 'edit'

/** What makes a new key unlike any that another person makes at the same time (DF-3). */
export const token = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 6)

/** The step where a field is asked: the first one that has it. */
export function homeOf(model: BuilderModel, key: string): BuilderStep | undefined {
  return model.steps.find((step) => fieldOf(step, key) !== undefined)
}

/** What a step lets its people do with a field. */
export function accessOf(step: BuilderStep, key: string): Access {
  if (fieldOf(step, key) === undefined || !lists(step.visible, key)) return 'hidden'
  // Several people who decide together change nothing (AS-7).
  if (decidesTogether(step)) return 'read'
  return lists(step.editable, key) ? 'edit' : 'read'
}

/** Change a field in every step that shows it. */
export function editField(
  model: BuilderModel,
  key: string,
  change: (field: BuilderField, isHome: boolean) => void
): void {
  const home = homeOf(model, key)
  for (const step of model.steps) {
    const field = fieldOf(step, key)
    if (field !== undefined) change(field, step === home)
  }
}

/** Set a part of a field that the model keeps as it was read, or clear it. */
export function setRaw(field: BuilderField, part: string, value: unknown): void {
  const raw = { ...(field.raw ?? {}) }
  if (value === undefined) delete raw[part]
  else raw[part] = value
  field.raw = raw
}

/** Let a step hide, show or change a field. An earlier answer that a step shows is a copy. */
export function setAccess(model: BuilderModel, stepKey: string, key: string, access: Access): void {
  const step = stepOf(model, stepKey)
  const home = homeOf(model, key)
  const source = fieldOf(home, key)
  if (step === undefined || home === undefined || source === undefined) return
  if (step === home) {
    if (access === 'hidden') {
      step.visible = setListed(step, step.visible, key, false)
      return
    }
    if (step.visible.trim() !== '') {
      step.visible = setListed(step, step.visible, key, true)
      if (splitList(step.visible).length === step.fields.length) step.visible = ''
    }
    setEditable(step, key, access === 'edit')
    return
  }
  if (access === 'hidden') {
    const { section } = fieldOf(step, key) ?? {}
    removeField(step, key)
    // A section that only held copies goes with the last of them.
    if (section !== undefined && fieldsInSection(step, section).length === 0) {
      step.sections = step.sections.filter((entry) => entry.key !== section)
    }
    return
  }
  if (fieldOf(step, key) === undefined) copyTo(step, home, source)
  else if (!lists(step.visible, key)) step.visible = setListed(step, step.visible, key, true)
  setEditable(step, key, access === 'edit')
}

function setEditable(step: BuilderStep, key: string, on: boolean): void {
  const all = step.fields.map((field) => field.key)
  const list = splitList(step.editable)
  const held = step.editable.trim() === '' ? all : list
  const next = all.filter((entry) => (entry === key ? on : held.includes(entry)))
  step.editable = next.length === 0 ? NOTHING : next.join(', ')
}

/** Put a copy of a field before the fields that the step asks itself. */
function copyTo(step: BuilderStep, home: BuilderStep, source: BuilderField): void {
  if (step.editable.trim() === '') {
    // The list was "every field"; the copy must not join it by itself.
    step.editable = step.fields.map((field) => field.key).join(', ') || NOTHING
  }
  const { required: _required, default: _default, ...raw } = source.raw ?? {}
  const from = home.sections.find((section) => section.key === source.section)
  const own = step.sections.length > 0 || from !== undefined
  if (own && step.sections.length === 0 && step.fields.length > 0) {
    const key = freshKey(step.key, step)
    step.sections = [{ key, collapsed: false }]
    for (const field of step.fields) field.section = key
  }
  const section = own ? (from?.key ?? home.key) : ''
  if (own && !step.sections.some((entry) => entry.key === section)) {
    const copies = step.sections.filter((entry) =>
      fieldsInSection(step, entry.key).some((field) => !lists(step.editable, field.key))
    ).length
    step.sections.splice(copies, 0, {
      key: section,
      ...(from?.label === undefined ? {} : { label: from.label }),
      collapsed: false,
    })
  }
  const copy: BuilderField = { ...structuredClone(source), raw, required: false, section }
  // In the order that the form asks: after the copy that stands before it there.
  const order = fieldsInOrder(home).map((field) => field.key)
  const before = new Set(order.slice(0, order.indexOf(source.key)))
  const at = step.fields.findLastIndex(
    (field) => before.has(field.key) && (!own || field.section === section)
  )
  const first = own ? step.fields.findIndex((field) => field.section === section) : 0
  step.fields.splice(at === -1 ? Math.max(0, first) : at + 1, 0, copy)
  if (step.visible.trim() !== '') step.visible = `${step.visible}, ${source.key}`
}

function freshKey(key: string, step: BuilderStep): string {
  let next = key
  for (let n = 2; step.sections.some((entry) => entry.key === next); n += 1) next = `${key}_${n}`
  return next
}

/** The fields that earlier steps ask, with the step that asks each. */
export function earlierFields(
  model: BuilderModel,
  stepKey: string
): readonly { readonly step: BuilderStep; readonly fields: readonly BuilderField[] }[] {
  const at = model.steps.findIndex((step) => step.key === stepKey)
  return model.steps
    .slice(0, Math.max(0, at))
    .map((step) => ({
      step,
      fields: fieldsInOrder(step).filter(
        (field) => field.control !== 'static' && homeOf(model, field.key) === step
      ),
    }))
    .filter((entry) => entry.fields.length > 0)
}

/** Show every earlier answer on a step, to read. */
export function showEarlier(model: BuilderModel, stepKey: string): void {
  for (const { fields } of earlierFields(model, stepKey)) {
    for (const field of fields) {
      const step = stepOf(model, stepKey)
      if (step !== undefined && accessOf(step, field.key) === 'hidden')
        setAccess(model, stepKey, field.key, 'read')
    }
  }
}

/** Remove a field: from every step when this one asks it, else only its copy here. */
export function dropField(model: BuilderModel, stepKey: string, key: string): void {
  const home = homeOf(model, key)
  if (home?.key !== stepKey) {
    setAccess(model, stepKey, key, 'hidden')
    return
  }
  removeField(home, key)
  for (const step of model.steps) if (step !== home) setDropped(step, key)
}

function setDropped(step: BuilderStep, key: string): void {
  const field = fieldOf(step, key)
  if (field === undefined) return
  removeField(step, key)
  if (field.section !== '' && fieldsInSection(step, field.section).length === 0) {
    step.sections = step.sections.filter((entry) => entry.key !== field.section)
  }
}

/** Give a field another key everywhere: its copies, their lists, the subject and the calls. */
export function renameEverywhere(model: BuilderModel, key: string, text: string): string {
  const home = homeOf(model, key)
  if (home === undefined) return key
  const next = renameField(model, home.key, key, text)
  if (next === key) return key
  for (const step of model.steps) {
    const copy = fieldOf(step, key)
    if (copy !== undefined) {
      copy.key = next
      const swap = (list: string): string =>
        splitList(list)
          .map((entry) => (entry === key ? next : entry))
          .join(', ')
      step.visible = swap(step.visible)
      step.editable = swap(step.editable)
      for (const part of step.parts) part.fields = swap(part.fields)
      for (const rule of step.rules) rule.targets = swap(rule.targets)
    }
    if (step.raw?.calls !== undefined) {
      step.raw = { ...step.raw, calls: withVariable(step.raw.calls, key, next) }
    }
  }
  const title = model.raw?.title
  if (typeof title === 'string') {
    model.raw = { ...model.raw, title: title.replaceAll(`{${key}}`, `{${next}}`) }
  }
  return next
}

function withVariable(value: unknown, key: string, next: string): unknown {
  if (Array.isArray(value)) return value.map((entry) => withVariable(entry, key, next))
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([name, entry]) => [
      name,
      name === 'var' && entry === key ? next : withVariable(entry, key, next),
    ])
  )
}

/** Where the form uses a field beside asking it, in words. */
export function usesOf(model: BuilderModel, key: string): readonly string[] {
  const uses: string[] = []
  for (const step of model.steps) {
    const name = stepName(step)
    if (readsOf(step.skipWhen).includes(key)) uses.push(`Decides whether ${name} is skipped`)
    const rules = step.rules.filter((rule) => readsOf(rule.when).includes(key)).length
    if (rules > 0)
      uses.push(`Read by ${rules} ${rules === 1 ? 'condition' : 'conditions'} in ${name}`)
    for (const part of step.parts) {
      if (readsOf(part.skipWhen).includes(key))
        uses.push(`Decides whether ${nameOfPart(part)} (${name}) is needed`)
    }
    if (targetsOfStep(step).includes(`field:${key}`)) uses.push(`Names the assignee of ${name}`)
    if (JSON.stringify(step.raw?.calls ?? null).includes(`{"var":"${key}"}`))
      uses.push(`Sent to a connection after ${name}`)
  }
  if (typeof model.raw?.title === 'string' && model.raw.title.includes(`{${key}}`))
    uses.push('Part of the request subject')
  return uses
}
