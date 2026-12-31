// WF-1, WF-2, #294: the edits of the workflow that need more than one line. A
// new step is one that works at once: it shows what was asked so far, changes
// none of it, has somebody to decide, and a rejection ends the request.

import {
  freshStepKey,
  keyFrom,
  removeStep,
  stepName,
  stepOf,
} from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type BuilderStep,
  NOTHING,
  readModel,
  type Transition,
  writeStep,
} from '../../../../app/builder/model.js'
import { accessOf, dropField, homeOf } from '../state/shared.js'
import { SEND_BACK, wayOf } from './facts.js'

type Raw = Record<string, unknown>
const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Fields of the step before, to read: nothing requires, signs or fills them again. */
function shown(fields: unknown): readonly Raw[] {
  return (Array.isArray(fields) ? fields : [])
    .filter(isRecord)
    .filter((field) => field.control !== 'static' && field.control !== 'signature')
    .map(({ required: _required, default: _default, valueFrom: _from, ...field }) => field)
}

/**
 * Add a step before the one at a position, after the request form. Returns its
 * key: with a `token` one that no other person's step has, until it gets a name (DF-3).
 */
export function addStepAt(model: BuilderModel, at: number, name: string, token?: string): string {
  const taken = model.steps.map((step) => step.key)
  const key =
    token === undefined
      ? keyFrom(name.toLowerCase(), taken) || `step${at + 1}`
      : freshStepKey(token)
  const before = model.steps[at - 1]
  const written = before === undefined ? {} : writeStep(before)
  const sections = (Array.isArray(written.sections) ? written.sections : [])
    .filter(isRecord)
    .map((section) => ({ ...section, fields: shown(section.fields) }))
    .filter((section) => section.fields.length > 0)
  const fields = shown(written.fields)
  // What hides an answer goes with it; what asked for one does not.
  const rules = (Array.isArray(written.rules) ? written.rules : [])
    .filter(isRecord)
    .filter(
      (rule) => rule.effect === 'hide' || rule.effect === 'show' || rule.effect === 'collapse'
    )
  const [step] = readModel({
    schemaVersion: 2,
    steps: [
      {
        key,
        ...(token === undefined ? {} : { label: name }),
        targets: [{ 'manager-of': 'starter' }],
        ...(sections.length > 0 ? { sections } : fields.length > 0 ? { fields } : {}),
        outcomes: ['approve', 'reject', SEND_BACK],
        transitions: { reject: { end: 'rejected', comment: 'required' } },
        ...(rules.length > 0 ? { rules } : {}),
      },
    ],
  }).steps
  if (step === undefined) return ''
  if (step.fields.length > 0) step.editable = NOTHING
  model.steps.splice(Math.max(1, at), 0, step)
  return key
}

/**
 * Take a step away, and with it the fields that only it asks: the later steps
 * would go on showing them and nobody could fill them in. One that a later
 * step can change stays there. Returns how many fields went.
 */
export function removeWithFields(model: BuilderModel, key: string): number {
  const step = stepOf(model, key)
  if (step === undefined || model.steps[0] === step) return 0
  const later = model.steps.slice(model.steps.indexOf(step) + 1)
  const gone = step.fields
    .map((field) => field.key)
    .filter(
      (field) =>
        homeOf(model, field) === step && !later.some((held) => accessOf(held, field) === 'edit')
    )
  for (const field of gone) dropField(model, key, field)
  removeStep(model, key)
  return gone.length
}

/** Where a control says that an outcome leads: `next`, `end:rejected` or `step:finance`. */
export function wayValue(model: BuilderModel, index: number, outcome: string): string {
  const way = wayOf(model, index, outcome)
  if (way.kind === 'end') return `end:${way.result}`
  if (way.kind === 'next' || way.kind === 'any-earlier') return 'next'
  return `step:${way.to}`
}

export function setOutcomeWay(step: BuilderStep, outcome: string, value: string): void {
  const { comment } = step.transitions[outcome] ?? {}
  const asks = comment === undefined ? {} : { comment }
  const at = value.indexOf(':')
  const [kind, name] = at === -1 ? [value, ''] : [value.slice(0, at), value.slice(at + 1)]
  const way: Transition | undefined =
    kind === 'end'
      ? { end: name }
      : kind === 'step'
        ? { to: name }
        : comment === undefined
          ? undefined
          : { next: true }
  if (way === undefined) delete step.transitions[outcome]
  else step.transitions[outcome] = { ...way, ...asks }
}

export function setOutcomeComment(step: BuilderStep, outcome: string, required: boolean): void {
  const { comment: _comment, ...way } = step.transitions[outcome] ?? {}
  if (required) {
    step.transitions[outcome] =
      way.end === undefined && way.to === undefined
        ? { next: true, comment: 'required' }
        : { ...way, comment: 'required' }
  } else if (way.end === undefined && way.to === undefined && outcome !== 'reject') {
    delete step.transitions[outcome]
  } else step.transitions[outcome] = way
}

/**
 * What a new place in the order would break: the steps whose jump would then
 * lead back. A jump that goes back is a return and asks for a comment.
 */
export function orderAfter(model: BuilderModel, key: string, to: number): readonly string[] {
  const from = model.steps.findIndex((step) => step.key === key)
  const order = model.steps.map((step) => step.key).filter((entry) => entry !== key)
  order.splice(to, 0, key)
  if (from === -1) return []
  return model.steps.flatMap((step) =>
    Object.values(step.transitions).flatMap((way) => {
      if (way.to === undefined || (way.to !== key && step.key !== key)) return []
      const before =
        model.steps.findIndex((entry) => entry.key === way.to) > model.steps.indexOf(step)
      const after = order.indexOf(way.to) > order.indexOf(step.key)
      return before === after ? [] : [stepName(step)]
    })
  )
}
