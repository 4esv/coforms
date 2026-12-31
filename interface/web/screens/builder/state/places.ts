// RT-2, S03, DF-6: the names of the places of a form, which presence, conflicts
// and changes share, and the words that show them. Pure.

import {
  fieldLabels,
  fieldName,
  fieldOf,
  stepName,
  stepOf,
  wordsOf,
} from '../../../../app/builder/edits.js'
import { isRecord, split } from '../../../../app/builder/merge.js'
import {
  type BuilderModel,
  type Condition,
  conditionOf,
  isBuilderControl,
  treeOf,
} from '../../../../app/builder/model.js'
import { nameOfPart, partOf } from '../../../../app/builder/parts.js'
import type { AttributedChange } from '../../../../client/client.js'
import { conditionWords } from '../../../lib/words.js'
import { CONTROL_NAMES } from './controls.js'

/** The name of a step or a field on every screen. Without a step it is the form itself. */
export function placeOf(step?: string, field?: string): string {
  if (step === undefined) return 'flow'
  return field === undefined ? `step:${step}` : `step:${step}/field:${field}`
}

/** The step and the field that a place names. */
export function partsOf(place: string): { readonly step?: string; readonly field?: string } {
  const match = /^step:([^/]+)(?:\/field:([^/]+))?/.exec(place)
  return {
    ...(match?.[1] === undefined ? {} : { step: match[1] }),
    ...(match?.[2] === undefined ? {} : { field: match[2] }),
  }
}

/** The control that a place names after its step and field: "Label" in "step:request/field:city/Label". */
export function controlOf(place: string): string | undefined {
  return /^(?:flow|step:[^/]+(?:\/field:[^/]+)?)\/(?!field:)(.+)$/.exec(place)?.[1]
}

/** Where a person is, in words: "City, Label". */
export function whereWords(model: BuilderModel, where: string): string {
  const control = controlOf(where)
  return `${placeName(model, where)}${control === undefined ? '' : `, ${control}`}`
}

/** The place that shows a path of the definition. */
export function placeOfPath(path: string): string {
  const parts = split(path)
  if (parts[0] !== 'steps' || parts[1] === undefined) return 'flow'
  const at = parts.indexOf('fields')
  return placeOf(parts[1], at === -1 ? undefined : parts[at + 1])
}

/**
 * Where a conflict stands on the screen. What this person removed has no place
 * of its own any more: a field shows at its step, and a step at the form.
 */
export function placeOfConflict(model: BuilderModel, path: string): string {
  const { step, field } = partsOf(placeOfPath(path))
  const held = step === undefined ? undefined : stepOf(model, step)
  if (held === undefined) return 'flow'
  return placeOf(held.key, fieldOf(held, field ?? '') === undefined ? undefined : field)
}

/** The tab that shows a conflict, from the tab that is open. */
export function tabOfConflict(model: BuilderModel, path: string, tab: string): string {
  const { step, field } = partsOf(placeOfConflict(model, path))
  if (step === undefined) return 'settings'
  if (field !== undefined || path.includes('/fields/')) return 'fields'
  return tab === 'fields' ? tab : 'workflow'
}

/** The name of what a conflict is about, also when this person removed it. */
export function conflictName(
  model: BuilderModel,
  conflict: { readonly path: string; readonly theirs: unknown }
): string {
  const place = placeOfPath(conflict.path)
  const { theirs } = conflict
  const label = partName(conflict.path) === '' && isRecord(theirs) ? theirs.label : undefined
  if (placeOfConflict(model, conflict.path) !== place && typeof label === 'string') return label
  return placeName(model, place)
}

/** A place in words: "Summary", "Chair review" or "Form settings". */
export function placeName(model: BuilderModel, place: string): string {
  const { step, field } = partsOf(place)
  if (step === undefined) return 'Form settings'
  const held = stepOf(model, step)
  if (field === undefined) return held === undefined ? wordsOf(step) : stepName(held)
  const entry = fieldOf(held, field)
  return entry === undefined ? wordsOf(field) : fieldName(entry)
}

const PARTS: Readonly<Record<string, string>> = {
  label: 'Label',
  control: 'Type',
  options: 'Options',
  statement: 'Statement',
  required: 'Required',
  default: 'Default value',
  collapsed: 'Closed at first',
  targets: 'Assignees',
  outcomes: 'Outcomes',
  skipWhen: 'Skip condition',
  completion: 'Decision rule',
  rules: 'Conditions',
  transitions: 'Where outcomes lead',
  calls: 'Connection calls',
  visible: 'Shown fields',
  editable: 'Fields that can be changed',
  steps: 'Order of the steps',
  fields: 'Order of the fields',
  sections: 'Order of the sections',
  parts: 'Parts',
  reminderMinutes: 'Reminder',
  deadlineMinutes: 'Due time',
  escalationTargets: 'Escalation',
  takeover: 'Take over',
  idleMinutes: 'Time without activity',
  commentReaders: 'Who reads the comments',
  undoHours: 'Undo period',
  finalStep: 'Final step',
  anonymous: 'Open without signing in',
  title: 'Request subject',
}

/** What a path changes, in one or two words; empty for a whole step or field. */
export function partName(path: string): string {
  const parts = split(path)
  const last = parts.at(-1) ?? ''
  // The key of a step or a field may be a word of the definition too.
  const isEntry = ['steps', 'fields', 'sections', 'parts'].includes(parts.at(-2) ?? '')
  return isEntry ? '' : (PARTS[last] ?? '')
}

/** What somebody changed at one place: "Label, Required"; empty for all of it. */
export function changedParts(paths: readonly string[]): string {
  // What a step shows and lets people change follows its fields, so it is news only alone.
  const own = paths.filter((path) => !/\/(?:visible|editable)$/.test(path))
  return [...new Set((own.length === 0 ? paths : own).map(partName))].filter(Boolean).join(', ')
}

/** "Dana Ruiz changed Label", with the place where the words do not stand at it. */
export function changedWords(
  recent: { readonly who: string; readonly what: string },
  name?: string
): string {
  const { who, what } = recent
  if (name === undefined) return `${who} changed ${what === '' ? 'this' : what}`
  return `${who} changed ${name}${what === '' ? '' : `: ${what}`}`
}

/**
 * The names of the fields and steps that a change took away. One that got
 * another key, or moved to another part of the form, is still there.
 */
export function removedNames(
  before: BuilderModel,
  after: BuilderModel,
  paths: readonly string[]
): readonly string[] {
  const has = (model: BuilderModel, place: string): boolean => {
    const { step, field } = partsOf(place)
    const held = stepOf(model, step ?? '')
    return held !== undefined && (field === undefined || fieldOf(held, field) !== undefined)
  }
  const entries = paths.filter((path) => partName(path) === '').map(placeOfPath)
  const fresh = entries.filter((place) => !has(before, place) && has(after, place))
  const holder = (place: string): string => place.slice(0, place.lastIndexOf('/') + 1)
  const gone = entries.filter(
    (place) =>
      has(before, place) &&
      !has(after, place) &&
      !fresh.some((entry) => holder(entry) === holder(place))
  )
  return [...new Set(gone.map((place) => placeName(before, place)))]
}

/** A condition as a sentence: "Total is more than 10,000 and Funding source is Grant". */
export function conditionSentence(
  model: BuilderModel,
  condition: Condition,
  wanted = true
): string {
  const fields = new Map<string, { label: string; control: string; currency?: string }>()
  for (const step of model.steps) {
    for (const field of step.fields) {
      if (!fields.has(field.key))
        fields.set(field.key, {
          label: fieldName(field),
          control: field.control,
          ...(typeof field.raw?.currency === 'string' ? { currency: field.raw.currency } : {}),
        })
    }
  }
  return conditionWords(treeOf(condition), fields, { wanted })
}

const EFFECT: Readonly<Record<string, string>> = {
  show: 'Shown',
  collapse: 'Closed',
  require: 'Required',
  lock: 'Locked',
  skip: 'Skipped',
}

/** A condition with what it does. "Hidden when it is not" reads as "Shown when it is". */
export const ruleSentence = (
  model: BuilderModel,
  rule: { readonly effect: string; readonly when: Condition }
): string =>
  rule.effect === 'hide'
    ? `Shown when ${conditionSentence(model, rule.when, false)}`
    : `${EFFECT[rule.effect] ?? 'Changes'} when ${conditionSentence(model, rule.when)}`

/** What a sentence about a value needs: the form, and the names of people. */
export interface Named {
  readonly model: BuilderModel
  readonly targetWords: (target: string) => string
}

/** A value of the definition as a person reads it. */
export function valueWords(form: Named, path: string, value: unknown): string {
  if (value === undefined) return partName(path) === '' ? 'Removed' : 'Not set'
  if (value === true) return 'Yes'
  if (value === false) return 'No'
  const last = split(path).at(-1)
  if (last === 'control' && isBuilderControl(value)) return CONTROL_NAMES[value]
  if (last === 'finalStep') return wordsOf(String(value))
  if (typeof value !== 'object' || value === null) return String(value)
  const labels = fieldLabels(form.model)
  if (last === 'skipWhen') return conditionSentence(form.model, conditionOf(value))
  if (last === 'completion' && isRecord(value)) return `${String(value.count)} people`
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None'
    return value
      .map((entry) => {
        if (!isRecord(entry)) {
          const text = String(entry)
          if (last === 'options') return text
          return labels.get(text) ?? wordsOf(text)
        }
        const [kind, name] = Object.entries(entry)[0] ?? ['', '']
        if (last === 'targets' || last === 'escalationTargets')
          return form.targetWords(kind === 'starter' ? 'starter' : `${kind}:${String(name)}`)
        if (last === 'rules')
          return `${wordsOf(String(entry.effect))} when ${conditionSentence(form.model, conditionOf(entry.when))}`
        if (typeof entry.label === 'string') return entry.label
        return typeof entry.key === 'string' ? wordsOf(entry.key) : 'Changed'
      })
      .join(', ')
  }
  const { key, label } = value as Record<string, unknown>
  if (typeof label === 'string') return `Kept as “${label}”`
  return typeof key === 'string' ? 'Kept' : 'Set'
}

/** Who decides on a step (WF-6): "Lee, 2 approvals", or its parts: "Finance: Lee; Legal: Nobody". */
export function whoWords(form: Named, value: unknown): string {
  const who = isRecord(value) ? value : {}
  const people = (entry: Record<string, unknown>): string => {
    const names = Array.isArray(entry.targets) ? entry.targets : []
    const words = names.length === 0 ? 'Nobody' : valueWords(form, '/targets', names)
    const { completion } = entry
    if (completion === 'all') return `${words}, all of them`
    const needed = isRecord(completion) ? Number(completion.count) : 1
    return needed > 1 ? `${words}, ${needed} of them` : words
  }
  if (!Array.isArray(who.parts)) return people(who)
  return who.parts
    .filter(isRecord)
    .map((part) => {
      const { key, label } = part
      const name = nameOfPart({ key: String(key), label: typeof label === 'string' ? label : '' })
      return `${name}: ${people(part)}`
    })
    .join('; ')
}

const isPart = (path: string): boolean => split(path)[2] === 'parts' && split(path).length > 3

/** Which part of a step a path is about (WF-6): ": Finance", or nothing. */
function partWords(model: BuilderModel, path: string): string {
  if (!isPart(path)) return ''
  const [, step = '', , key = ''] = split(path)
  const held = stepOf(model, step)
  const part = held === undefined ? undefined : partOf(held, key)
  return `: ${part === undefined ? wordsOf(key) : nameOfPart(part)}`
}

/** One change as a sentence: "Amount: Required is now “Yes”". */
export function changeWords(form: Named, change: AttributedChange): string {
  const place = placeOfPath(change.path)
  const name = `${place === 'flow' ? 'Form' : placeName(form.model, place)}${partWords(form.model, change.path)}`
  const what = partName(change.path)
  const last = split(change.path).at(-1) ?? ''
  if (what === '' && /\badded\b/.test(change.message)) return `${name} is new`
  if (what === '' && /\bremoved\b/.test(change.message)) {
    return isPart(change.path) ? `${name} is removed` : `${wordsOf(last)} is removed`
  }
  if (what.startsWith('Order')) return `${name}: the order changed`
  if (change.after === undefined && change.before === undefined) {
    return what === '' ? `${name} changed` : `${name}: ${what} changed`
  }
  const part = what === '' ? wordsOf(last) : what
  if (change.after === undefined) return `${name}: ${part} is cleared`
  return `${name}: ${part} is now “${valueWords(form, change.path, change.after)}”`
}
