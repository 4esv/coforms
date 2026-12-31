// Issue #224, #264, #294, DF-1, DF-4, FM-1, FM-2, FM-3, FM-5, ID-3, WF-5, SE-3,
// SE-4, AS-3, AS-7: the builder's model of a flow definition. It reads a v2
// definition into what the builder edits and writes it back. It keeps every
// part it does not edit (a field default, a connector read, a rule it cannot
// draw) as it read it, so a save never drops what the CLI or another builder
// wrote (DF-4, I9). Pure functions only (I6); the engine decides what is valid
// (A9).

import type { Grant } from '../../client/client.js'
import { type Definition, isRecord, same } from './merge.js'

/**
 * The controls that the builder offers, in the schema's order (FM-1, FM-8). The builder states the list because I12 keeps it on the public API
 * and the generated client, which names no control set; the integration test
 * exercises a non-default control through the real form.
 */
export const BUILDER_CONTROLS = [
  'text',
  'long-text',
  'number',
  'money',
  'date',
  'select',
  'multi-select',
  'checkbox',
  'radio',
  'yes-no',
  'email',
  'phone',
  'file',
  'user',
  'static',
  'repeating',
  'signature',
] as const

/** One of the controls the builder edits (FM-1). */
export type BuilderControl = (typeof BUILDER_CONTROLS)[number]

/** The choice controls whose option list the builder edits (FM-1). */
export const CHOICE_CONTROLS: ReadonlySet<BuilderControl> = new Set([
  'select',
  'multi-select',
  'radio',
])

/** The takeover settings of a step (AS-3, S10); the empty string means absent. */
export const TAKEOVERS = ['', 'always', 'after-idle', 'never'] as const
export type Takeover = (typeof TAKEOVERS)[number]

/** The six effects of a rule (FM-2). */
export const RULE_EFFECTS = ['show', 'hide', 'collapse', 'require', 'lock', 'skip'] as const
export type RuleEffect = (typeof RULE_EFFECTS)[number]

/** The comparisons the condition builder draws (FM-5). */
export const COMPARE_OPS = ['==', '!=', '<', '<=', '>', '>=', 'in'] as const
export type CompareOp = (typeof COMPARE_OPS)[number]

/** A literal on the right of a comparison; `in` takes a list. */
export type Literal = string | number | boolean | readonly (string | number | boolean)[]

/**
 * One condition as the builder draws it (FM-2, FM-5, ADR 0008): a comparison
 * of one value with a literal, an all-of or any-of group, a negation, or the
 * JSON text of a tree the builder cannot draw, kept as it was read.
 */
export type Condition =
  | { readonly kind: 'compare'; op: CompareOp; left: string; right: Literal }
  | { readonly kind: 'group'; op: 'and' | 'or'; items: Condition[] }
  | { readonly kind: 'not'; item: Condition }
  | { readonly kind: 'json'; text: string }

/** On a list of field keys: the list is meant, even when it names no field (FM-3). */
export const NOTHING = '-'

/** One field the builder edits in place. */
export type BuilderField = {
  /** The field as it was read, so the parts the builder does not edit are kept (DF-4). */
  raw?: Record<string, unknown>
  key: string
  label: string
  control: BuilderControl
  /** The options as text, one on each line; a single line may list them with commas. */
  options: string
  /** What a person signs in a signature field (FM-8); empty means the label. */
  statement?: string
  required: boolean
  /** The key of the section the field belongs to; empty for a flat field (FM-1). */
  section: string
}

/** One named group of fields of a step (FM-1). */
export type BuilderSection = {
  key: string
  /** What people read; without it the key in words (ADR 0032). */
  label?: string
  collapsed: boolean
}

/** One rule of a step (FM-2): a condition, an effect and the comma-separated targets. */
export type BuilderRule = {
  when: Condition
  effect: RuleEffect
  targets: string
}

/** One destination of an outcome (WF-2): the end with a result, a named step, or the next one. */
export type Transition = {
  readonly to?: string
  readonly end?: string
  readonly next?: true
  readonly comment?: 'required'
}

/**
 * One part of a step that asks several parts at the same time (WF-6, ADR 0037).
 * What it leaves empty comes from the step.
 */
export type BuilderPart = {
  /** The part as it was read, so what the builder does not edit is kept (DF-4). */
  raw?: Record<string, unknown>
  key: string
  /** What people read; empty means the key in words (ADR 0032). */
  label: string
  targets: string[]
  /** How many people of the part must approve (AS-7): empty for one, `all`, or a number. */
  completion: string
  /** The condition that leaves the part out, or undefined for none. */
  skipWhen: Condition | undefined
  /** The comma-separated keys that its people see (FM-3); empty means what the step shows. */
  fields: string
  reminderMinutes: string
  deadlineMinutes: string
  /** The comma-separated targets that the escalation adds to the part (SE-4). */
  escalationTargets: string
}

/** One step the builder edits in place. */
export type BuilderStep = {
  /** The step as it was read, so the parts the builder does not edit are kept (DF-4). */
  raw?: Record<string, unknown>
  key: string
  /** Who acts on it. Empty on a step with parts, where each part has its own. */
  targets: string[]
  /** The parts that decide side by side (WF-6), or none. */
  parts: BuilderPart[]
  outcomes: string
  /** Where an outcome sends the submission (WF-2), by outcome; absent is the next step. */
  transitions: Record<string, Transition>
  /** The interval between two reminders in minutes, as typed (SE-3, S12). */
  reminderMinutes: string
  /** The deadline from the task's start in minutes, as typed (SE-4, S12). */
  deadlineMinutes: string
  /** When an assignee may take over a claimed task (AS-3, S10). */
  takeover: Takeover
  /** The idle period before an after-idle takeover, in minutes, as typed (AS-3). */
  idleMinutes: string
  /** Whether only the people who decide read the comments of the decisions (VT-3, ADR 0021). */
  commentReaders: '' | 'deciders'
  /** Who must decide before the step completes (AS-7): empty for the first, `all`, or a number. */
  completion: string
  /** The comma-separated targets the escalation adds at the deadline (SE-4, S12). */
  escalationTargets: string
  /** The comma-separated keys the step shows; empty means every field (FM-3). */
  visible: string
  /**
   * The comma-separated keys the actor may edit (FM-3): empty means every
   * field of the step, and `NOTHING` alone means none, as in the definition of
   * a step that only reads.
   */
  editable: string
  fields: BuilderField[]
  sections: BuilderSection[]
  /** The condition that skips the step (WF-1, S05), or undefined for none. */
  skipWhen: Condition | undefined
  rules: BuilderRule[]
}

/** The whole definition as the builder edits it (DF-1). */
export type BuilderModel = {
  /** The definition as it was read, so the parts the builder does not edit are kept (DF-4). */
  raw?: Record<string, unknown>
  /** Whether the form is open without a sign-in (ID-3). */
  anonymous: boolean
  /** The undo period in hours, as typed (WF-5); empty means the server default. */
  undoHours: string
  /** The key of the step after which the flow is final (WF-5); empty means none. */
  finalStep: string
  steps: BuilderStep[]
}

// The model (DF-1, DF-4, I9): the pure read of a v2 definition into what the
// builder edits, and the pure write back. Both keep what the builder does
// not edit, so `writeDefinition(readModel(definition))` is `definition`.

/** The v2 definition the builder writes (DF-1, DF-4, I9). */
export function writeDefinition(model: BuilderModel): Record<string, unknown> {
  const flow: Record<string, unknown> = { ...(model.raw ?? {}) }
  flow.schemaVersion = 2
  setOrDelete(flow, 'anonymous', model.anonymous ? true : undefined)
  setOrDelete(flow, 'undoHours', positiveMinutes(model.undoHours))
  setOrDelete(flow, 'finalStep', nonEmpty(model.finalStep))
  setOrDelete(flow, 'emailFields', emailFieldsOf(model))
  flow.steps = model.steps.map((step, index) => {
    const body = writeStep(step)
    if (!assumed(step, body, index, model.steps.length)) return body
    const { outcomes: _, ...rest } = body
    return rest
  })
  return flow
}

/** The most answers that an email holds. */
export const MAX_EMAIL_FIELDS = 6
/** The controls whose answers no email holds (SE-2, ADR 0034). */
const NOT_IN_EMAIL: ReadonlySet<string> = new Set(['static', 'file', 'repeating', 'signature'])

/** The fields whose answers an email may hold. */
export function fieldsForEmail(model: BuilderModel): readonly BuilderField[] {
  const fields = model.steps.flatMap((step) => step.fields)
  return [...new Map(fields.map((field) => [field.key, field])).values()].filter(
    (field) => !NOT_IN_EMAIL.has(field.control)
  )
}

/** The chosen ones, as long as the form has them: a removed field leaves the emails too. */
export function emailFieldsOf(model: BuilderModel): readonly string[] | undefined {
  const held = model.raw?.emailFields
  if (!Array.isArray(held)) return undefined
  const usable = new Set(fieldsForEmail(model).map((field) => field.key))
  const kept = held.filter((key) => usable.has(key))
  return kept.length === 0 ? undefined : kept
}

/** What a step without outcomes shows: its place in the form decides. */
const outcomeAt = (index: number, total: number): string =>
  index === total - 1 ? 'submit' : 'approve'

/**
 * The definition names no outcome for the step and nobody touched the step:
 * what the builder shows there is its own word, so it is no change of the form
 * (DF-6). A step that somebody changed names its outcomes, because a step
 * without one lets nobody answer (WF-2).
 */
function assumed(
  step: BuilderStep,
  body: Readonly<Record<string, unknown>>,
  index: number,
  total: number
): boolean {
  if (step.raw === undefined || step.raw.outcomes !== undefined) return false
  if (step.outcomes.trim() !== outcomeAt(index, total)) return false
  const { outcomes: _, ...rest } = body
  return same(rest, step.raw)
}

export function writeStep(step: BuilderStep): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(step.raw ?? {}) }
  body.key = step.key
  const divided = step.parts.length > 0
  setOrDelete(body, 'targets', divided ? undefined : writeTargets(step.targets))
  setOrDelete(body, 'parts', divided ? step.parts.map(writePart) : undefined)
  const fields = step.fields.map(writeField)
  if (step.sections.length > 0) {
    // A step shows either flat fields or sections (FM-1): a field whose
    // section is gone joins the first one.
    delete body.fields
    const first = step.sections[0]?.key ?? ''
    body.sections = step.sections.map((section) => ({
      key: section.key,
      ...(section.label === undefined || section.label.trim() === ''
        ? {}
        : { label: section.label.trim() }),
      ...(section.collapsed ? { collapsed: true } : {}),
      fields: step.fields
        .map((field, index) => ({ field, written: fields[index] }))
        .filter(
          ({ field }) =>
            field.section === section.key ||
            (section.key === first && !step.sections.some((entry) => entry.key === field.section))
        )
        .map(({ written }) => written),
    }))
  } else {
    delete body.sections
    setOrDelete(body, 'fields', fields.length === 0 ? undefined : fields)
  }
  const keys = step.fields.map((field) => field.key)
  setOrDelete(body, 'visible', listOrUndefined(step.visible))
  // The step's assignees edit the fields the builder adds (FM-3); without
  // this list the engine makes no field editable and the form is read-only.
  // A step that several people decide changes no field (AS-7): two answers in
  // one field would overwrite each other.
  const editable =
    step.editable.trim() === ''
      ? keys.length === 0
        ? undefined
        : keys
      : listOrUndefined(step.editable)
  setOrDelete(body, 'editable', decidesTogether(step) ? undefined : editable)
  setOrDelete(body, 'outcomes', listOrUndefined(step.outcomes))
  // A label belongs to an outcome that the step has (ADR 0032).
  const labels = isRecord(body.outcomeLabels) ? body.outcomeLabels : {}
  const named = splitList(step.outcomes).filter((name) => typeof labels[name] === 'string')
  setOrDelete(
    body,
    'outcomeLabels',
    named.length === 0 ? undefined : Object.fromEntries(named.map((name) => [name, labels[name]]))
  )
  const led = splitList(step.outcomes).filter((name) => step.transitions[name] !== undefined)
  setOrDelete(
    body,
    'transitions',
    led.length === 0
      ? undefined
      : Object.fromEntries(led.map((name) => [name, step.transitions[name]]))
  )
  setOrDelete(body, 'reminderMinutes', positiveMinutes(step.reminderMinutes))
  setOrDelete(body, 'deadlineMinutes', positiveMinutes(step.deadlineMinutes))
  // Nobody claims a step with parts, so nobody can take it over (WF-6).
  const takeover = divided ? '' : step.takeover
  setOrDelete(body, 'takeover', nonEmpty(takeover))
  setOrDelete(
    body,
    'idleMinutes',
    takeover === 'after-idle' ? positiveMinutes(step.idleMinutes) : undefined
  )
  setOrDelete(body, 'commentReaders', nonEmpty(step.commentReaders))
  setOrDelete(body, 'completion', divided ? undefined : completionOf(step))
  setOrDelete(body, 'escalationTargets', listOrUndefined(step.escalationTargets)?.map(targetOf))
  setOrDelete(body, 'skipWhen', step.skipWhen === undefined ? undefined : treeOf(step.skipWhen))
  setOrDelete(
    body,
    'rules',
    step.rules.length === 0
      ? undefined
      : step.rules.map((rule) => ({
          when: treeOf(rule.when),
          effect: rule.effect,
          targets: splitList(rule.targets),
        }))
  )
  return body
}

function writeTargets(targets: readonly string[]): readonly Record<string, string>[] {
  return targets
    .map((target) => target.trim())
    .filter((target) => target !== '')
    .map(targetOf)
}

function writePart(part: BuilderPart): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(part.raw ?? {}) }
  body.key = part.key
  setOrDelete(body, 'label', nonEmpty(part.label))
  body.targets = writeTargets(part.targets)
  setOrDelete(body, 'completion', completionOf(part))
  setOrDelete(body, 'skipWhen', part.skipWhen === undefined ? undefined : treeOf(part.skipWhen))
  // No field at all is a list of its own: without the list the part sees every field.
  const sees = part.fields.trim() === NOTHING ? [] : listOrUndefined(part.fields)
  setOrDelete(body, 'fields', sees)
  setOrDelete(body, 'reminderMinutes', positiveMinutes(part.reminderMinutes))
  setOrDelete(body, 'deadlineMinutes', positiveMinutes(part.deadlineMinutes))
  setOrDelete(body, 'escalationTargets', listOrUndefined(part.escalationTargets)?.map(targetOf))
  return body
}

/** Every target that a step names, through its parts too (AS-1, WF-6). */
export function targetsOfStep(step: {
  readonly targets: readonly string[]
  readonly parts?: readonly { readonly targets: readonly string[] }[]
}): readonly string[] {
  const { parts = [] } = step
  const all = parts.length === 0 ? step.targets : parts.flatMap((part) => part.targets)
  return [...new Set(all.map((target) => target.trim()).filter((target) => target !== ''))]
}

/** Whether more than one person may have to decide on a step (AS-7, WF-6). */
export function decidesTogether(step: {
  readonly completion: string
  readonly parts?: readonly unknown[]
}): boolean {
  return (
    (step.parts ?? []).length > 0 ||
    step.completion === 'all' ||
    positiveMinutes(step.completion) !== undefined
  )
}

/** The completion policy a step writes (AS-7): absent for the first person who decides. */
function completionOf(step: Pick<BuilderStep, 'raw' | 'completion'>): unknown {
  const held = step.raw?.completion
  if (readCompletion(held) === step.completion.trim()) return held
  if (step.completion === 'all') return 'all'
  const count = positiveMinutes(step.completion)
  return count === undefined ? undefined : { count }
}

function readCompletion(value: unknown): string {
  if (value === 'all') return 'all'
  return isRecord(value) ? minutesOf(value.count) : ''
}

function writeField(field: BuilderField): Record<string, unknown> {
  const body: Record<string, unknown> = { ...(field.raw ?? {}) }
  body.key = field.key
  body.control = field.control
  setOrDelete(body, 'label', nonEmpty(field.label))
  setOrDelete(
    body,
    'statement',
    field.control === 'signature' ? nonEmpty(field.statement ?? '') : undefined
  )
  setOrDelete(body, 'options', CHOICE_CONTROLS.has(field.control) ? optionList(field) : undefined)
  setOrDelete(body, 'required', field.required ? true : undefined)
  // Only what holds amounts has a currency (ADR 0033).
  if (field.control !== 'money' && field.control !== 'repeating') delete body.currency
  return body
}

/** The options of a choice field: one on each line, or a comma-separated list on one line. */
export function optionList(field: BuilderField): readonly string[] {
  const held = field.raw?.options
  if (Array.isArray(held) && field.options === optionText(held)) return held
  return field.options.includes('\n')
    ? field.options
        .split('\n')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    : splitList(field.options)
}

function optionText(options: unknown): string {
  if (!Array.isArray(options)) return ''
  return options.filter((option): option is string => typeof option === 'string').join('\n')
}

/** Read a v2 definition into the builder's editable model (DF-1, DF-4). */
export function readModel(definition: Record<string, unknown> | undefined): BuilderModel {
  const raw = definition === undefined ? {} : { ...definition }
  const steps = Array.isArray(raw.steps) ? raw.steps : []
  return {
    raw,
    anonymous: raw.anonymous === true,
    undoHours: minutesOf(raw.undoHours),
    finalStep: typeof raw.finalStep === 'string' ? raw.finalStep : '',
    steps:
      steps.length === 0
        ? [defaultStep(1)]
        : steps.map((body, index) => readStep(body, index, steps.length)),
  }
}

function readStep(body: unknown, index: number, total: number): BuilderStep {
  const step = isRecord(body) ? body : {}
  const outcomes = Array.isArray(step.outcomes) ? step.outcomes : []
  const sections: BuilderSection[] = []
  const fields: BuilderField[] = []
  if (Array.isArray(step.sections)) {
    for (const entry of step.sections) {
      if (!isRecord(entry) || typeof entry.key !== 'string') continue
      sections.push({
        key: entry.key,
        ...(typeof entry.label === 'string' ? { label: entry.label } : {}),
        collapsed: entry.collapsed === true,
      })
      for (const field of Array.isArray(entry.fields) ? entry.fields : []) {
        const read = readField(field, entry.key)
        if (read !== undefined) fields.push(read)
      }
    }
  }
  for (const field of Array.isArray(step.fields) ? step.fields : []) {
    const read = readField(field, '')
    if (read !== undefined) fields.push(read)
  }
  const rules: BuilderRule[] = []
  for (const rule of Array.isArray(step.rules) ? step.rules : []) {
    if (!isRecord(rule) || !isRuleEffect(rule.effect)) continue
    rules.push({
      when: conditionOf(rule.when),
      effect: rule.effect,
      targets: Array.isArray(rule.targets) ? rule.targets.map(String).join(', ') : '',
    })
  }
  const parts = (Array.isArray(step.parts) ? step.parts : []).flatMap(readPart)
  return {
    raw: step,
    key: typeof step.key === 'string' ? step.key : `step${index + 1}`,
    targets: readTargets(step.targets, parts.length > 0 ? [] : ['starter']),
    parts,
    outcomes: outcomes.length > 0 ? outcomes.join(', ') : outcomeAt(index, total),
    transitions: isRecord(step.transitions)
      ? ({ ...step.transitions } as Record<string, Transition>)
      : {},
    reminderMinutes: minutesOf(step.reminderMinutes),
    deadlineMinutes: minutesOf(step.deadlineMinutes),
    takeover: isTakeover(step.takeover) ? step.takeover : '',
    idleMinutes: minutesOf(step.idleMinutes),
    commentReaders: step.commentReaders === 'deciders' ? 'deciders' : '',
    completion: readCompletion(step.completion),
    escalationTargets: readTargets(step.escalationTargets, []).join(', '),
    visible: Array.isArray(step.visible) ? step.visible.map(String).join(', ') : '',
    // Without the list the engine lets nobody change a field, so a step that
    // shows the answers of an earlier one stays as it is (FM-3, DF-4). A step
    // of several people has no list by itself (AS-7), and the first step is
    // there to be filled in.
    editable: Array.isArray(step.editable)
      ? step.editable.map(String).join(', ')
      : index === 0 ||
          fields.length === 0 ||
          decidesTogether({ completion: readCompletion(step.completion), parts })
        ? ''
        : NOTHING,
    fields,
    sections,
    skipWhen: step.skipWhen === undefined ? undefined : conditionOf(step.skipWhen),
    rules,
  }
}

function readPart(body: unknown): readonly BuilderPart[] {
  if (!isRecord(body) || typeof body.key !== 'string') return []
  const { fields } = body
  return [
    {
      raw: body,
      key: body.key,
      label: typeof body.label === 'string' ? body.label : '',
      targets: readTargets(body.targets, []),
      completion: readCompletion(body.completion),
      skipWhen: body.skipWhen === undefined ? undefined : conditionOf(body.skipWhen),
      fields: !Array.isArray(fields)
        ? ''
        : fields.length === 0
          ? NOTHING
          : fields.map(String).join(', '),
      reminderMinutes: minutesOf(body.reminderMinutes),
      deadlineMinutes: minutesOf(body.deadlineMinutes),
      escalationTargets: readTargets(body.escalationTargets, []).join(', '),
    },
  ]
}

/** The builder's default step, matching the engine's starter definition (DF-1). */
export function defaultStep(index: number): BuilderStep {
  return {
    key: index === 1 ? 'start' : `step${index}`,
    targets: ['starter'],
    parts: [],
    outcomes: 'submit',
    transitions: {},
    reminderMinutes: '',
    deadlineMinutes: '',
    takeover: '',
    idleMinutes: '',
    commentReaders: '',
    completion: '',
    escalationTargets: '',
    visible: '',
    editable: '',
    fields: [],
    sections: [],
    skipWhen: undefined,
    rules: [],
  }
}

function readField(body: unknown, section: string): BuilderField | undefined {
  if (!isRecord(body) || typeof body.key !== 'string') return undefined
  const control = body.control
  return {
    raw: body,
    key: body.key,
    label: typeof body.label === 'string' ? body.label : '',
    control: isBuilderControl(control) ? control : 'text',
    options: optionText(body.options),
    ...(typeof body.statement === 'string' ? { statement: body.statement } : {}),
    required: body.required === true,
    section,
  }
}

/** Whether a definition names one of the controls the builder offers (FM-1). */
export function isBuilderControl(value: unknown): value is BuilderControl {
  return typeof value === 'string' && (BUILDER_CONTROLS as readonly string[]).includes(value)
}

export function isTakeover(value: unknown): value is Takeover {
  return typeof value === 'string' && (TAKEOVERS as readonly string[]).includes(value)
}

export function isRuleEffect(value: unknown): value is RuleEffect {
  return typeof value === 'string' && (RULE_EFFECTS as readonly string[]).includes(value)
}

export function isCompareOp(value: string): value is CompareOp {
  return (COMPARE_OPS as readonly string[]).includes(value)
}

/** The targets of a definition as the builder's text, or the fallback when there are none. */
function readTargets(value: unknown, fallback: readonly string[]): string[] {
  const targets = Array.isArray(value) ? value : []
  const read: string[] = []
  for (const target of targets) {
    if (!isRecord(target)) continue
    if (target.starter !== undefined) read.push('starter')
    else if (typeof target.group === 'string') read.push(`group:${target.group}`)
    else if (typeof target.team === 'string') read.push(`team:${target.team}`)
    else if (typeof target.field === 'string') read.push(`field:${target.field}`)
    else if (typeof target['manager-of'] === 'string')
      read.push(`manager-of:${target['manager-of']}`)
    else if (typeof target.user === 'string') read.push(target.user)
  }
  // An empty list is a step that lost its last assignee, which is not the starter.
  return Array.isArray(value) ? read : [...fallback]
}

/**
 * The target a builder input names (AS-1, #252, I12). `group:<id>` and
 * `team:<name>` keep their kind, so the engine resolves the directory group
 * or the team live; `field:<key>` and `manager-of:<who>` are the dynamic
 * targets of AS-1; `user:<id>` and a bare id are the same user (ID-4).
 */
export function targetOf(value: string): Record<string, string> {
  const target = value.trim()
  if (target === 'starter') return { starter: 'starter' }
  const separator = target.indexOf(':')
  if (separator > 0 && separator < target.length - 1) {
    const kind = target.slice(0, separator)
    const name = target.slice(separator + 1).trim()
    if (
      name !== '' &&
      (kind === 'group' ||
        kind === 'team' ||
        kind === 'user' ||
        kind === 'field' ||
        kind === 'manager-of')
    ) {
      return { [kind]: name }
    }
  }
  return { user: target }
}

// The condition builder (FM-2, FM-5, ADR 0008): one JSON Logic tree in, one
// out. A tree the builder cannot draw stays JSON text and is written back as
// it was read.

/** Read a JSON Logic tree into the condition the builder draws, or keep it as JSON. */
export function conditionOf(tree: unknown): Condition {
  const json = (): Condition => ({ kind: 'json', text: JSON.stringify(tree) })
  if (!isRecord(tree)) return json()
  const entries = Object.entries(tree)
  if (entries.length !== 1) return json()
  const [operator, operands] = entries[0] as [string, unknown]
  if (!Array.isArray(operands)) return json()
  if (isCompareOp(operator)) {
    if (operands.length !== 2) return json()
    const [left, right] = operands as [unknown, unknown]
    if (!isRecord(left) || typeof left.var !== 'string' || Object.keys(left).length !== 1)
      return json()
    if (operator === 'in') {
      if (!Array.isArray(right) || !right.every(isScalar)) return json()
      return { kind: 'compare', op: operator, left: left.var, right: [...right] }
    }
    if (!isScalar(right)) return json()
    return { kind: 'compare', op: operator, left: left.var, right }
  }
  if (operator === 'and' || operator === 'or') {
    if (operands.length === 0) return json()
    return { kind: 'group', op: operator, items: operands.map(conditionOf) }
  }
  if (operator === '!' && operands.length === 1) {
    return { kind: 'not', item: conditionOf(operands[0]) }
  }
  return json()
}

/** The JSON Logic tree of a condition (FM-5). JSON text that does not parse is kept as text. */
export function treeOf(condition: Condition): unknown {
  switch (condition.kind) {
    case 'compare':
      return { [condition.op]: [{ var: condition.left }, condition.right] }
    case 'group':
      return { [condition.op]: condition.items.map(treeOf) }
    case 'not':
      return { '!': [treeOf(condition.item)] }
    case 'json':
      try {
        return JSON.parse(condition.text)
      } catch {
        return condition.text
      }
  }
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/** The symbol of one comparison as the builder shows it (S05). */
export const COMPARE_SYMBOLS: Readonly<Record<CompareOp, string>> = {
  '==': '=',
  '!=': '≠',
  '<': '<',
  '<=': '≤',
  '>': '>',
  '>=': '≥',
  in: 'in',
}

/**
 * A condition in plain words (S05, FM-2): each value by its field label, the
 * reserved context values as Step and User, each comparison by its symbol, a
 * group joined by its word and a negation as "not (...)". JSON the builder
 * cannot draw shows as it is.
 */
export function conditionText(condition: Condition, labels: ReadonlyMap<string, string>): string {
  switch (condition.kind) {
    case 'compare':
      return `${valueLabel(condition.left, labels)} ${COMPARE_SYMBOLS[condition.op]} ${literalText(condition.right)}`
    case 'group':
      return condition.items
        .map((item) =>
          item.kind === 'group' ? `(${conditionText(item, labels)})` : conditionText(item, labels)
        )
        .join(` ${condition.op} `)
    case 'not':
      return `not (${conditionText(condition.item, labels)})`
    case 'json':
      return ruleText(condition.text) ?? condition.text
  }
}

/** The words for a TypeScript rule (#296): its label, or the first line of its source. */
function ruleText(json: string): string | undefined {
  let node: unknown
  try {
    node = JSON.parse(json)
  } catch {
    return undefined
  }
  if (!isRecord(node) || typeof node.ts !== 'string') return undefined
  if (typeof node.label === 'string') return node.label
  const [first, ...rest] = node.ts.trim().split('\n')
  return rest.length === 0 ? first : `${first.trimEnd()} ...`
}

/** The label of a value a condition reads: a field label, or Step and User for the context (FM-2). */
function valueLabel(path: string, labels: ReadonlyMap<string, string>): string {
  if (path === 'context.step') return 'Step'
  if (path === 'context.user') return 'User'
  return labels.get(path) ?? path
}

export function literalText(value: Literal): string {
  return Array.isArray(value) ? value.map(String).join(', ') : String(value)
}

/**
 * Whether the signed-in person may make a structural change to the flow
 * (DF-5, S03): a grant that holds `flow.build` on the flow, on every flow or
 * on the organization. The server authorizes the change again (AC-1, I8).
 */
export function canBuild(grants: readonly Grant[], slug: string): boolean {
  const covering = new Set(['org', '*', 'flow:*', `flow:${slug}`])
  return grants.some((grant) => grant.scopes.includes('flow.build') && covering.has(grant.resource))
}

/**
 * The principal that a target's grant names (AS-1, ID-4, #252): a group grant
 * names `group:<id>` and a team grant names `team:<name>`, while a user grant
 * names the bare id. The server merges both spellings of a group and a team
 * into the principal's grants. A field or manager-of target resolves per
 * instance, so it names no principal here.
 */
export function principalOfTarget(target: string): string {
  const trimmed = target.trim()
  if (trimmed.startsWith('group:')) {
    const id = trimmed.slice('group:'.length).trim()
    return id === '' ? '' : `group:${id}`
  }
  if (trimmed.startsWith('team:')) {
    const name = trimmed.slice('team:'.length).trim()
    return name === '' ? '' : `team:${name}`
  }
  if (trimmed.startsWith('field:') || trimmed.startsWith('manager-of:')) return ''
  return userTargetOf(trimmed)
}

/**
 * The principal that the starter input names (#232, ID-4). `user:<id>` and a
 * bare id are the same user, and `team:<name>` stays one team for the engine.
 */
export function principalOfStarter(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '') return ''
  if (trimmed.startsWith('team:') || trimmed.startsWith('group:')) {
    return principalOfTarget(trimmed)
  }
  return userTargetOf(trimmed)
}

/** The starters on one flow: grants on the flow that hold `instance.start` (#232). */
export function startersOf(grants: readonly Grant[], slug: string): string[] {
  const resource = `flow:${slug}`
  const starters: string[] = []
  for (const grant of grants) {
    if (grant.resource !== resource) continue
    if (!grant.scopes.includes('instance.start')) continue
    if (!starters.includes(grant.principal)) starters.push(grant.principal)
  }
  return starters
}

/** The immutable id of a user target, without the optional `user:` prefix (ID-4). */
function userTargetOf(target: string): string {
  return target.startsWith('user:') ? target.slice('user:'.length).trim() : target
}

/** Split a comma-separated list, trimming and dropping empty entries. */
export function splitList(text: string): string[] {
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

/** A comma-separated list as an array, or undefined when it is empty. */
function listOrUndefined(text: string): string[] | undefined {
  const list = splitList(text).filter((entry) => entry !== NOTHING)
  return list.length === 0 ? undefined : list
}

/** A trimmed string, or undefined when it is empty. */
function nonEmpty(text: string): string | undefined {
  const trimmed = text.trim()
  return trimmed === '' ? undefined : trimmed
}

/** Set one key of a definition body, or delete it when the value is absent. */
function setOrDelete(body: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined) delete body[key]
  else body[key] = value
}

/** Read a positive integer from a builder input, or undefined when it is empty or invalid. */
export function positiveMinutes(text: string): number | undefined {
  const trimmed = text.trim()
  if (!/^[1-9][0-9]*$/.test(trimmed)) return undefined
  return Number(trimmed)
}

/** Read one positive-integer setting of a definition as the builder input's text (SE-3, SE-4, WF-5). */
function minutesOf(value: unknown): string {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? String(value) : ''
}

/**
 * Apply one edit to a definition. Only the steps and the settings that the
 * edit touches are written again, so an edit of one step never rewrites
 * another one that a second person has open (DF-3).
 */
export function applyEdit(
  definition: Definition,
  mutate: (model: BuilderModel) => void
): Definition {
  const untouched = writeDefinition(readModel(definition))
  const model = readModel(definition)
  mutate(model)
  const written = writeDefinition(model)
  const held = Array.isArray(definition.steps) ? definition.steps : []
  const next: Definition = { ...definition }
  for (const key of new Set([...Object.keys(untouched), ...Object.keys(written)])) {
    if (key !== 'steps' && !same(untouched[key], written[key])) setOrDelete(next, key, written[key])
  }
  next.steps = (written.steps as readonly Definition[]).map((step) => {
    const at = (untouched.steps as readonly Definition[]).findIndex((entry) => same(entry, step))
    if (at !== -1 && held[at] !== undefined) return held[at]
    // A step that gets parts leaves its people to them. The server keeps the
    // empty list, so the draft here has it too: else an undo takes the list for
    // a change of somebody else (WF-6).
    return step.parts === undefined ? step : { ...step, targets: [] }
  })
  return same(next, definition) ? definition : next
}
