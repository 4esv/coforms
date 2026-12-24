// FM-2, FM-5, ADR 0008: the pure part of the condition builder. A condition is
// a tree of comparisons, groups and negations; anything else is TypeScript,
// which the server checks. The values a comparison offers come from the
// control of the field it reads.

import { fieldName } from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderModel,
  COMPARE_OPS,
  type CompareOp,
  type Condition,
  conditionOf,
  type Literal,
  optionList,
  treeOf,
} from '../../../../app/builder/model.js'

export const isGroup = (condition: Condition): condition is Extract<Condition, { kind: 'group' }> =>
  condition.kind === 'group'

/** A field that a condition can read, and the step that asks for it first. */
export interface Readable {
  readonly key: string
  readonly label: string
  readonly step: string
  readonly field: BuilderField
}

const SILENT: ReadonlySet<string> = new Set(['static', 'signature', 'file', 'repeating'])

/** What a condition of a step can read: every answer from the steps before it, and its own with `own`. */
export function readableFields(
  model: BuilderModel,
  index: number,
  own = false
): readonly Readable[] {
  const found = new Map<string, Readable>()
  model.steps.slice(0, own ? index + 1 : index).forEach((step) => {
    for (const field of step.fields) {
      if (found.has(field.key) || SILENT.has(field.control)) continue
      found.set(field.key, { key: field.key, label: fieldName(field), step: step.key, field })
    }
  })
  return [...found.values()]
}

const NUMERIC: ReadonlySet<string> = new Set(['number', 'money'])

/** The comparisons that make sense for a field, in the words people pick them by. */
export function comparisonsFor(
  field: BuilderField | undefined
): readonly (readonly [op: CompareOp, words: string])[] {
  const control = field?.control ?? 'text'
  if (NUMERIC.has(control)) {
    return [
      ['>', 'is over'],
      ['>=', 'is at least'],
      ['<', 'is under'],
      ['<=', 'is at most'],
      ['==', 'is'],
      ['!=', 'is not'],
    ]
  }
  if (control === 'checkbox' || control === 'yes-no') {
    return [
      ['==', 'is'],
      ['!=', 'is not'],
    ]
  }
  return [
    ['==', 'is'],
    ['!=', 'is not'],
    ['in', 'is one of'],
  ]
}

export type ValueKind =
  | 'number'
  | 'money'
  | 'boolean'
  | 'yes-no'
  | 'choice'
  | 'choices'
  | 'person'
  | 'text'
  | 'list'

/** The control that a comparison takes its value from. */
export function valueKind(field: BuilderField | undefined, op: CompareOp): ValueKind {
  const control = field?.control ?? 'text'
  if (control === 'number' || control === 'money') return op === 'in' ? 'list' : control
  if (control === 'checkbox') return 'boolean'
  if (control === 'yes-no') return op === 'in' ? 'list' : 'yes-no'
  if (field !== undefined && optionList(field).length > 0) return op === 'in' ? 'choices' : 'choice'
  if (control === 'user') return op === 'in' ? 'list' : 'person'
  return op === 'in' ? 'list' : 'text'
}

/** The value a comparison starts with after its field or its operator changed: the old one when it still fits. */
export function valueFor(field: BuilderField | undefined, op: CompareOp, held: Literal): Literal {
  const kind = valueKind(field, op)
  const one = Array.isArray(held) ? held[0] : (held as string | number | boolean)
  const options = field === undefined ? [] : optionList(field)
  switch (kind) {
    case 'number':
    case 'money':
      return typeof one === 'number' ? one : ''
    case 'boolean':
      return typeof one === 'boolean' ? one : true
    case 'yes-no':
      return one === 'no' ? 'no' : 'yes'
    case 'choice':
      return options.includes(String(one)) ? String(one) : ''
    case 'choices':
      return (Array.isArray(held) ? held : [one]).map(String).filter((v) => options.includes(v))
    case 'list':
      return Array.isArray(held) ? held : one === '' || one === undefined ? [] : [one]
    default:
      return typeof one === 'string' ? one : ''
  }
}

/** A first comparison on a field. */
export function comparisonOn(readable: Readable | undefined): Condition {
  const op = comparisonsFor(readable?.field)[0]?.[0] ?? '=='
  return {
    kind: 'compare',
    op,
    left: readable?.key ?? '',
    right: valueFor(readable?.field, op, ''),
  }
}

/** The comparison after its field changed: the operator stays when the new field has it. */
export function withField(
  condition: Extract<Condition, { kind: 'compare' }>,
  readable: Readable
): Condition {
  const ops = comparisonsFor(readable.field).map(([op]) => op)
  const op = ops.includes(condition.op) ? condition.op : (ops[0] ?? '==')
  return {
    ...condition,
    left: readable.key,
    op,
    right: valueFor(readable.field, op, condition.right),
  }
}

/** A comparison without a field or a value: it cannot be saved yet. */
export function unfinished(condition: Condition): boolean {
  switch (condition.kind) {
    case 'compare':
      return (
        condition.left === '' ||
        condition.right === '' ||
        (Array.isArray(condition.right) && condition.right.length === 0)
      )
    case 'group':
      return condition.items.length === 0 || condition.items.some(unfinished)
    case 'not':
      return unfinished(condition.item)
    case 'json':
      return sourceOf(condition)?.source.trim() === ''
  }
}

/** Whether the visual builder can show the whole tree. */
export function isVisual(condition: Condition): boolean {
  switch (condition.kind) {
    case 'compare':
      return true
    case 'group':
      return condition.items.every(isVisual)
    case 'not':
      return isVisual(condition.item)
    case 'json':
      return false
  }
}

export interface Source {
  readonly source: string
  readonly label: string
}

/** The TypeScript of a condition that is written as such; undefined for every other one. */
export function sourceOf(condition: Condition): Source | undefined {
  if (condition.kind !== 'json') return undefined
  try {
    const node = JSON.parse(condition.text) as { ts?: unknown; label?: unknown }
    if (typeof node?.ts !== 'string') return undefined
    return { source: node.ts, label: typeof node.label === 'string' ? node.label : '' }
  } catch {
    return undefined
  }
}

/** A condition written in TypeScript. The server erases the types and checks it at the save. */
export function fromSource({ source, label }: Source): Condition {
  return conditionOf({ ts: source, ...(label.trim() === '' ? {} : { label: label.trim() }) })
}

const read = (path: string): string => {
  const [root, ...rest] = path.split('.')
  if (root === 'context') return ['context', ...rest].join('.')
  return /^[A-Za-z_$][\w$]*$/.test(path) ? `data.${path}` : `data[${JSON.stringify(path)}]`
}
const literal = (value: Literal): string =>
  Array.isArray(value)
    ? `[${value.map((entry) => JSON.stringify(entry)).join(', ')}]`
    : JSON.stringify(value)

/** The same condition as one TypeScript expression, to go on from in the source. */
export function toTypeScript(condition: Condition): string {
  switch (condition.kind) {
    case 'compare':
      return condition.op === 'in'
        ? `${literal(condition.right)}.includes(${read(condition.left)})`
        : `${read(condition.left)} ${condition.op === '==' ? '===' : condition.op === '!=' ? '!==' : condition.op} ${literal(condition.right)}`
    case 'group':
      return condition.items
        .map((item) =>
          isGroup(item) && item.items.length > 1 ? `(${toTypeScript(item)})` : toTypeScript(item)
        )
        .join(condition.op === 'and' ? ' && ' : ' || ')
    case 'not':
      return `!(${toTypeScript(condition.item)})`
    case 'json':
      return sourceOf(condition)?.source ?? JSON.stringify(treeOf(condition))
  }
}

/** The message of a refused save when it is about TypeScript, without the words around it. */
export function sourceProblem(reason: string): string | undefined {
  if (!/rule|TypeScript|syntax|expected|unexpected/i.test(reason)) return undefined
  const said = reason
    .replace(/^the definition is not valid:\s*/i, '')
    .replace(/^the skip condition of step [^:]+:\s*/i, '')
  return said.charAt(0).toUpperCase() + said.slice(1)
}

export const isCompare = (op: string): op is CompareOp =>
  (COMPARE_OPS as readonly string[]).includes(op)

// The tree as the builder draws it: a negation is a property of its group, so
// a person picks "None of these" and never meets an operator with one operand.

export type GroupMode = 'all' | 'any' | 'none' | 'not-all'
export type Drawn =
  | Extract<Condition, { kind: 'compare' }>
  | { readonly kind: 'group'; readonly mode: GroupMode; readonly items: readonly Drawn[] }
  /** A part written in TypeScript or in another form, kept as it is. */
  | { readonly kind: 'kept'; readonly condition: Condition }

export type DrawnGroup = Extract<Drawn, { kind: 'group' }>

export function drawn(condition: Condition): Drawn {
  switch (condition.kind) {
    case 'compare':
      return condition
    case 'group':
      return {
        kind: 'group',
        mode: condition.op === 'and' ? 'all' : 'any',
        items: condition.items.map(drawn),
      }
    case 'not':
      return condition.item.kind === 'group'
        ? {
            kind: 'group',
            mode: condition.item.op === 'and' ? 'not-all' : 'none',
            items: condition.item.items.map(drawn),
          }
        : { kind: 'group', mode: 'none', items: [drawn(condition.item)] }
    case 'json':
      return { kind: 'kept', condition }
  }
}

/** The root of the builder is always a group, so that a second condition has a place. */
export function drawnRoot(condition: Condition | undefined): DrawnGroup {
  if (condition === undefined) return { kind: 'group', mode: 'all', items: [] }
  const node = drawn(condition)
  return node.kind === 'group' ? node : { kind: 'group', mode: 'all', items: [node] }
}

/** The condition of a drawn tree; a group of one is that one. */
export function undrawn(node: Drawn): Condition {
  if (node.kind === 'compare') return node
  if (node.kind === 'kept') return node.condition
  const items = node.items.map(undrawn)
  const [only] = items
  const inner: Condition =
    items.length === 1 && only !== undefined
      ? only
      : { kind: 'group', op: node.mode === 'all' || node.mode === 'not-all' ? 'and' : 'or', items }
  return node.mode === 'all' || node.mode === 'any' ? inner : { kind: 'not', item: inner }
}
