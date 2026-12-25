// DX-5, DF-1, DF-4, FM-1, FM-5: write a flow, and its test cases, in TypeScript.
//
// `defineFlow` takes the flow with each field declared once, and gives the
// definition that the JSON file holds. The types know the field keys, so a
// condition, a visibility list or a target that names a missing field is an
// error in the editor. Node strips types without checking them, so every
// mistake that would change the flow is refused here again when it runs.
//
// This is a folder of its own because it is a public surface: `coforms` in
// an import names it, and the engine never imports it. It adds no format. The
// parser, the canonical form and the push are the ones that a JSON file has.

import type { Case, CaseFile, Expectation, FieldState } from '../engine/caseFile.js'
import {
  type ControlType,
  type Field,
  type FlowDefinition,
  type FlowStep,
  type JsonValue,
  type RuleEffect,
  SCHEMA_VERSION,
  type StepCompletion,
} from '../engine/definition.js'
import type { StepPart } from '../engine/parts.js'

export type { CaseFile, FlowDefinition, JsonValue }

type ChoiceControl = 'select' | 'multi-select' | 'radio'

/** One field, declared under its key. Only a choice control takes options. */
export type FieldSpec = Omit<Field, 'key' | 'control' | 'options' | 'optionsFrom'> &
  (
    | {
        readonly control: ChoiceControl
        readonly options?: readonly string[]
        readonly optionsFrom?: string
      }
    | { readonly control: Exclude<ControlType, ChoiceControl> }
  )

/** The fields of a flow, by key. */
export type FieldSpecs = Readonly<Record<string, FieldSpec>>

/** What a control records, as the API gives it. */
type ControlValues = {
  readonly number: number
  readonly money: number
  readonly checkbox: boolean
  readonly 'yes-no': 'yes' | 'no'
  readonly repeating: readonly Readonly<Record<string, JsonValue>>[]
}

type OptionOf<S> = S extends { readonly options: readonly (infer O)[] } ? O : string

/** The value of one field. A control without a type of its own records text. */
export type ValueOf<S extends FieldSpec> = S['control'] extends 'multi-select'
  ? readonly OptionOf<S>[]
  : S['control'] extends ChoiceControl
    ? OptionOf<S>
    : S['control'] extends keyof ControlValues
      ? ControlValues[S['control']]
      : string

type KeyOf<F> = Extract<keyof F, string>
type ValueKey<F extends FieldSpecs> = {
  [K in KeyOf<F>]: F[K]['control'] extends 'static' | 'signature' ? never : K
}[KeyOf<F>]
type RequiredKey<F extends FieldSpecs> = {
  [K in ValueKey<F>]: F[K] extends { readonly required: true } ? K : never
}[ValueKey<F>]
type PersonKey<F extends FieldSpecs> = {
  [K in KeyOf<F>]: F[K]['control'] extends 'user' ? K : never
}[KeyOf<F>]

/**
 * The values of a flow. A required field is there once its step is done; a
 * field that is not required may be absent.
 */
export type Values<F extends FieldSpecs> = {
  readonly [K in RequiredKey<F>]: ValueOf<F[K]>
} & { readonly [K in Exclude<ValueKey<F>, RequiredKey<F>>]?: ValueOf<F[K]> }

/** What a rule knows beside the values: the step, and who has it open. */
export type RuleContext = { readonly step: string; readonly user: string }

/**
 * A rule as a function. It runs in the sandbox on its own, so it reads its two
 * arguments and nothing else: a constant or an import outside it is not there.
 */
export type RuleTest<F extends FieldSpecs, C = RuleContext> = (
  data: Values<F>,
  context: C
) => boolean

/** A rule as a function, with the words that a person reads in place of the code. */
export type LabelledRule<F extends FieldSpecs, C = RuleContext> = {
  readonly label: string
  readonly test: RuleTest<F, C>
}

type Scalar = string | number | boolean | null
type Operand<F extends FieldSpecs, C> = Scalar | Tree<F, C>
type Pair<F extends FieldSpecs, C> = readonly [Operand<F, C>, Operand<F, C>]
type Comparison =
  | '=='
  | '==='
  | '!='
  | '!=='
  | '<'
  | '<='
  | '>'
  | '>='
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
type OneOf<T> = { [K in keyof T]: { readonly [P in K]: T[K] } }[keyof T]

type ContextPath<C> = C extends null ? never : `context.${keyof C & string}`

/** A condition as the expression tree of the file. The builder can draw this one. */
export type Tree<F extends FieldSpecs, C = RuleContext> =
  | { readonly var: ValueKey<F> | ContextPath<C> }
  | OneOf<{ readonly [K in Comparison]: Pair<F, C> }>
  | { readonly in: readonly [Operand<F, C>, Operand<F, C> | readonly Scalar[]] }
  | { readonly and: readonly Condition<F, C>[] }
  | { readonly or: readonly Condition<F, C>[] }
  | { readonly not: Condition<F, C> }
  | { readonly '!': Condition<F, C> }
  | { readonly '!!': Condition<F, C> }
  | { readonly if: readonly [Condition<F, C>, Operand<F, C>, Operand<F, C>] }

/** A condition: a tree, or a function. A function may stand inside a tree. */
export type Condition<F extends FieldSpecs, C = RuleContext> =
  | Tree<F, C>
  | RuleTest<F, C>
  | LabelledRule<F, C>

/** Who a step goes to. A field target names a field with the control `user`. */
export type TargetSpec<F extends FieldSpecs> =
  | { readonly user: string }
  | { readonly group: string }
  | { readonly team: string }
  | { readonly field: PersonKey<F> }
  | { readonly starter: 'starter' }
  | { readonly 'manager-of': 'starter' }

/** One part of a step. Its fields are keys that the step shows. Every other setting is as in the file. */
type PartSpec<F extends FieldSpecs> = Omit<
  StepPart,
  'targets' | 'escalationTargets' | 'fields' | 'skipWhen'
> & {
  readonly targets: readonly TargetSpec<F>[]
  readonly escalationTargets?: readonly TargetSpec<F>[]
  readonly fields?: readonly KeyOf<F>[]
  /** It belongs to no person, so it has no context. */
  readonly skipWhen?: Condition<F, null>
}

type SectionSpec<F extends FieldSpecs> = {
  readonly key: string
  readonly label?: string
  readonly fields: readonly KeyOf<F>[]
  readonly collapsed?: boolean
}

type RuleSpec<F extends FieldSpecs> = {
  readonly when: Condition<F>
  readonly effect: RuleEffect
  readonly targets: readonly (KeyOf<F> | `section:${string}`)[]
}

/** One step. It lists the keys of the fields it shows. Every other setting is as in the file. */
export type StepSpec<F extends FieldSpecs, S extends string> = Omit<
  FlowStep,
  | 'key'
  | 'targets'
  | 'escalationTargets'
  | 'fields'
  | 'sections'
  | 'visible'
  | 'editable'
  | 'skipWhen'
  | 'rules'
  | 'parts'
  | 'completion'
> & {
  readonly key: S
  readonly escalationTargets?: readonly TargetSpec<F>[]
  readonly fields?: readonly KeyOf<F>[]
  readonly sections?: readonly SectionSpec<F>[]
  readonly visible?: readonly KeyOf<F>[]
  readonly editable?: readonly KeyOf<F>[]
  /** It belongs to no person, so it has no context. */
  readonly skipWhen?: Condition<F, null>
  readonly rules?: readonly RuleSpec<F>[]
} & (
    | {
        readonly targets: readonly TargetSpec<F>[]
        readonly completion?: StepCompletion
        readonly parts?: never
      }
    | {
        /** The parts that decide at the same time (WF-6). The step then has no targets of its own. */
        readonly parts: readonly [PartSpec<F>, PartSpec<F>, ...PartSpec<F>[]]
        readonly targets?: never
        readonly completion?: never
        readonly takeover?: never
        readonly idleMinutes?: never
      }
  )

/** A setting that no field has. An inferred type would let it pass. */
type NoOther<X> = { readonly [P in Exclude<keyof X, keyof Field>]: never }

/** A flow: its settings as in the file, its fields once, and its steps. */
export type FlowSpec<F extends FieldSpecs, S extends string> = Omit<
  FlowDefinition,
  'schemaVersion' | 'steps' | 'finalStep'
> & {
  readonly fields: F & { readonly [K in keyof F]: NoOther<F[K]> }
  readonly steps: readonly StepSpec<F, S>[]
  readonly finalStep?: NoInfer<S>
}

declare const TYPES: unique symbol

/** The definition, and the types of its fields and steps for `defineCases` and `FlowValues`. */
export type DefinedFlow<F extends FieldSpecs, S extends string> = FlowDefinition & {
  readonly [TYPES]?: { readonly fields: F; readonly steps: S }
}

/** The values of a flow made with `defineFlow`: `FlowValues<typeof flow>`. */
export type FlowValues<D> = D extends DefinedFlow<infer F, string> ? Values<F> : never

/** Write a flow. The result is the definition; `coforms flow push` takes the file. */
export function defineFlow<const F extends FieldSpecs, const S extends string>(
  flow: FlowSpec<F, S>
): DefinedFlow<F, S> {
  const { fields, steps, ...settings } = flow
  return {
    ...settings,
    schemaVersion: SCHEMA_VERSION,
    steps: steps.map((step, index) => stepOf(fields, step, index === 0)),
  }
}

type CaseData<F extends FieldSpecs> = {
  readonly [K in ValueKey<F>]?: ValueOf<F[K]> | null
}

/** The test cases of a flow, with its field keys, option names and step keys. */
export type CasesSpec<F extends FieldSpecs, S extends string> = Omit<CaseFile, 'data' | 'cases'> & {
  readonly data?: CaseData<F>
  readonly cases: readonly (Omit<Case, 'data' | 'actions' | 'expect'> & {
    readonly data?: CaseData<F>
    readonly actions?: readonly (Omit<NonNullable<Case['actions']>[number], 'data' | 'to'> & {
      readonly data?: CaseData<F>
      readonly to?: S
    })[]
    readonly expect: Omit<
      Expectation,
      'route' | 'skipped' | 'parts' | 'who' | 'outcomes' | 'fields' | 'at'
    > & {
      readonly route?: readonly S[]
      readonly skipped?: readonly S[]
      readonly parts?: { readonly [K in S]?: readonly string[] }
      /** By step, or by `step/part` for one part of it. */
      readonly who?: { readonly [K in S | `${S}/${string}`]?: readonly string[] }
      readonly outcomes?: { readonly [K in S]?: readonly string[] }
      readonly fields?: {
        readonly [K in S]?: {
          readonly [P in KeyOf<F> | `section:${string}`]?: FieldState | readonly FieldState[]
        }
      }
      readonly at?: S
    }
  })[]
}

/** Write the test cases of a flow. `coforms flow test` takes the file. */
export function defineCases<F extends FieldSpecs, S extends string>(
  _flow: DefinedFlow<F, S>,
  cases: CasesSpec<NoInfer<F>, NoInfer<S>>
): CaseFile {
  return cases as CaseFile
}

/** One step with its fields copied in. */
function stepOf<F extends FieldSpecs>(
  specs: F,
  step: StepSpec<F, string>,
  request: boolean
): FlowStep {
  const { fields, sections, skipWhen, rules, parts, targets, ...settings } = step
  // A step that only shows a field does not ask for it again.
  const asks = (key: string) =>
    step.editable === undefined ? request : (step.editable as readonly string[]).includes(key)
  const copy = (key: string): Field => {
    const spec: FieldSpec | undefined = Object.hasOwn(specs, key) ? specs[key] : undefined
    if (spec === undefined) {
      throw new Error(`flow: step ${step.key} names the field ${key}, which the flow does not have`)
    }
    if (asks(key)) return { key, ...spec }
    const { required: _required, default: _default, ...shown } = spec
    return { key, ...shown }
  }
  return {
    ...settings,
    targets: targets ?? [],
    ...(fields === undefined ? {} : { fields: fields.map(copy) }),
    ...(sections === undefined
      ? {}
      : {
          sections: sections.map((section) => ({ ...section, fields: section.fields.map(copy) })),
        }),
    ...(skipWhen === undefined ? {} : { skipWhen: conditionOf(skipWhen) }),
    ...(rules === undefined
      ? {}
      : { rules: rules.map((rule) => ({ ...rule, when: conditionOf(rule.when) })) }),
    ...(parts === undefined
      ? {}
      : {
          parts: parts.map(({ skipWhen: out, ...part }) => ({
            ...part,
            ...(out === undefined ? {} : { skipWhen: conditionOf(out) }),
          })),
        }),
  } as FlowStep
}

/** The tree of a condition, with each function as the `ts` node that the file holds. */
function conditionOf(condition: unknown): JsonValue {
  if (typeof condition === 'function') return { ts: sourceOf(condition) }
  if (Array.isArray(condition)) return condition.map(conditionOf)
  if (typeof condition !== 'object' || condition === null) return condition as JsonValue
  if ('test' in condition && typeof condition.test === 'function') {
    const { label } = condition as { label?: string }
    return { ts: sourceOf(condition.test), ...(label === undefined ? {} : { label }) }
  }
  return Object.fromEntries(
    Object.entries(condition).map(([key, value]) => [key, conditionOf(value)])
  )
}

/** An arrow function whose parameters have the names that a rule has already. */
const PLAIN_ARROW = /^(?:data|\(\s*(?:data\s*(?:,\s*context\s*)?)?,?\s*\))\s*=>\s*/

/**
 * The source of a rule function, as a person would write the rule: the
 * expression or the body alone when that says the same, else a call of the function.
 */
// biome-ignore lint/complexity/noBannedTypes: only the source of the function is read.
function sourceOf(rule: Function): string {
  const text = rule
    .toString()
    .replace(/[ \t]+$/gm, '')
    .trim()
  if (/^async\b|^(?:function)?\s*\*/.test(text)) {
    throw new Error(
      'flow: a rule gives true or false at once, so it cannot be async or a generator'
    )
  }
  const arrow = PLAIN_ARROW.exec(text)
  if (arrow !== null) {
    const rest = text.slice(arrow[0].length)
    return rest.startsWith('{') ? dedent(rest.slice(1, -1)) : rest
  }
  // A method, `test(data) { ... }`, is a function without the word.
  const call = /^(?:function\b|\(|[\w$]+\s*=>)/.test(text) ? text : `function ${text}`
  return `(${call})(data, context)`
}

/** A block without the indent of the file it stood in. */
function dedent(block: string): string {
  const lines = block
    .replace(/^\s*\n/, '')
    .trimEnd()
    .split('\n')
  const indents = lines.filter((line) => line.trim() !== '').map((line) => line.search(/\S/))
  const indent = Math.min(...indents)
  return lines.map((line) => line.slice(indent)).join('\n')
}
