// Issue #42, S05, FM-5, WF-1, I6, ADR 0008: the JSON Logic condition evaluator.
//
// FM-5 fixes one expression format for all rules: a JSON expression tree in
// JSON Logic syntax (ADR 0008). This module evaluates the subset that the
// stories use: a path read (`var`), comparison (`==`, `===`, `!=`, `!==`,
// `<`, `<=`, `>`, `>=`), membership (`in`), logic (`and`, `or`, `not`, `!`, `if`, `!!`) and arithmetic
// (`+`, `-`, `*`, `/`, `%`) and `cat`, which joins its operands to one text. It is a pure function of the expression and the
// data (I6): it reads no clock, no random source and no I/O. An unknown
// operator, an expression that is not one operator node, or a `var` path that
// the data does not have throws, so a wrong expression cannot give a silent
// wrong answer.
//
// Issue #296: a `ts` node is a TypeScript rule over `(data, context)` that
// gives a boolean. It stands anywhere in the tree and runs in the sandbox
// (sandbox.ts), which keeps it as pure as the rest.

import { CONTEXT_KEY, type FlowStep, type JsonValue } from './definition.js'
import { runRule, SandboxError } from './sandbox.js'

/** The data that a condition reads (S05): the values that a run supplies for the expression. */
export type ConditionData = Readonly<Record<string, JsonValue>>

/**
 * A TypeScript rule as a node of the tree (#296). `ts` is what the author wrote.
 * `js` is the same text without its types, made at the push (compile.ts), and
 * absent when there were none. `label` is what a person reads instead of code.
 */
export type TsNode = { readonly ts: string; readonly js?: string; readonly label?: string }

/** Whether a node is a TypeScript rule. A `ts` key with anything beside its own keys is refused. */
export function isTsNode(node: JsonValue): node is TsNode {
  if (!isJsonObject(node) || !('ts' in node)) return false
  for (const [key, value] of Object.entries(node)) {
    if (!['ts', 'js', 'label'].includes(key) || typeof value !== 'string') {
      throw new Error('condition: a ts node takes ts, and an optional label, as strings')
    }
  }
  return true
}

/** The words for a TypeScript rule: its label, or the first line of its source. */
export function tsNodeText(node: TsNode): string {
  if (node.label !== undefined) return node.label
  const lines = node.ts.trim().split('\n')
  return lines.length > 1 ? `${lines[0].trimEnd()} ...` : lines[0]
}

/** A rule that gave no answer, with the rule's name (FM-4, #296). The submission is refused. */
export class RuleFailed extends Error {
  override readonly name = 'RuleFailed'
  readonly rule: string

  constructor(rule: string, reason: string) {
    super(`${rule}: ${reason}`)
    this.rule = rule
  }

  static of(rule: string, error: unknown): RuleFailed {
    return new RuleFailed(rule, error instanceof Error ? error.message : String(error))
  }
}

/** The name of a step's skip condition, for a refusal. */
export function skipName(step: FlowStep): string {
  return `the skip condition of step ${step.key}`
}

/** The name of the skip condition of one part of a step (WF-6), for a refusal. */
export function partSkipName(step: Pick<FlowStep, 'key'>, part: { readonly key: string }): string {
  return `the skip condition of part ${part.key} of step ${step.key}`
}

/** The name of one rule of a step, for a refusal: its place, its effect and its targets. */
export function ruleName(step: FlowStep, index: number): string {
  const rule = step.rules?.[index]
  const does = rule === undefined ? '' : ` (${rule.effect} ${rule.targets.join(', ')})`
  return `rule ${index + 1} of step ${step.key}${does}`
}

/** Whether a named condition is true. A condition that fails throws `RuleFailed`. */
export function holds(rule: string, expr: JsonValue, data: ConditionData): boolean {
  try {
    return evaluate(expr, data) === true
  } catch (error) {
    throw RuleFailed.of(rule, error)
  }
}

/**
 * Evaluate a JSON Logic expression over the data (FM-5, S05, I6). The result is
 * the value of the expression: a comparison gives a boolean, `var` gives the
 * value at the path, and so on. It is deterministic: the same expression and
 * the same data give the same result.
 */
export function evaluate(expr: JsonValue, data: ConditionData): JsonValue {
  return resolve(expr, data)
}

/** Resolve one node: an operator node, or a literal value. An array is never a node. */
function resolve(expr: JsonValue, data: ConditionData): JsonValue {
  if (Array.isArray(expr)) {
    throw new Error('condition: an expression must be one operator node, not an array')
  }
  if (!isJsonObject(expr)) return expr
  if (isTsNode(expr)) return runTsNode(expr, data)
  const keys = Object.keys(expr)
  if (keys.length !== 1) {
    throw new Error('condition: an expression must be one operator node')
  }
  return evaluateOperator(keys[0], expr[keys[0]], data)
}

/** Run a TypeScript rule. `data` holds the values, and `context` the step and the user (FM-2). */
function runTsNode(node: TsNode, all: ConditionData): boolean {
  const { [CONTEXT_KEY]: context, ...data } = all
  try {
    return runRule(node.js ?? node.ts, data, context)
  } catch (error) {
    if (!(error instanceof SandboxError) || node.label === undefined) throw error
    throw new SandboxError(`"${node.label}": ${error.message}`)
  }
}

/**
 * Evaluate one operator node. The operands are resolved before the operator
 * applies, so a nested expression is evaluated once and in order.
 */
function evaluateOperator(operator: string, raw: JsonValue, data: ConditionData): JsonValue {
  if (operator === 'var') return readVar(raw, data)
  if (operator === 'in') return isIn(raw, data)
  if (operator === 'cat') return textOf(raw, data)
  const args = argsOf(raw, data)
  switch (operator) {
    case 'and':
      requireAtLeast(operator, args, 1)
      return args.reduce((accumulator, value) => (isTruthy(accumulator) ? value : accumulator))
    case 'or':
      requireAtLeast(operator, args, 1)
      return args.reduce((accumulator, value) => (isTruthy(accumulator) ? accumulator : value))
    case 'not':
    case '!':
      requireArgs(operator, args, 1)
      return !isTruthy(args[0])
    case '!!':
      requireArgs(operator, args, 1)
      return isTruthy(args[0])
    case 'if':
      requireArgs(operator, args, 3)
      return isTruthy(args[0]) ? args[1] : args[2]
    case '==':
      // biome-ignore lint/suspicious/noDoubleEquals: JSON Logic `==` is a loose comparison (FM-5).
      return compare(operator, args, (a, b) => a == b)
    case '===':
      return compare(operator, args, (a, b) => a === b)
    case '!=':
      // biome-ignore lint/suspicious/noDoubleEquals: JSON Logic `!=` is a loose comparison (FM-5).
      return compare(operator, args, (a, b) => a != b)
    case '!==':
      return compare(operator, args, (a, b) => a !== b)
    case '<':
      return compare(operator, args, (a, b) => Number(a) < Number(b))
    case '<=':
      return compare(operator, args, (a, b) => Number(a) <= Number(b))
    case '>':
      return compare(operator, args, (a, b) => Number(a) > Number(b))
    case '>=':
      return compare(operator, args, (a, b) => Number(a) >= Number(b))
    case '+':
      return arithmetic(operator, args, (a, b) => a + b)
    case '-':
      return arithmetic(operator, args, (a, b) => a - b)
    case '*':
      return arithmetic(operator, args, (a, b) => a * b)
    case '/':
      return arithmetic(operator, args, (a, b) => a / b)
    case '%':
      return arithmetic(operator, args, (a, b) => a % b)
    default:
      throw new Error(`condition: ${operator} is not a known operator`)
  }
}

/**
 * Join the operands to one text (JSON Logic `cat`). An answer that nobody gave
 * leaves its place empty, so a message about an optional field still goes out.
 */
function textOf(raw: JsonValue, data: ConditionData): string {
  const words = (value: JsonValue): string => {
    if (Array.isArray(value)) return value.map(words).join(', ')
    if (value === null) return ''
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
  }
  return (Array.isArray(raw) ? raw : [raw])
    .map((part) => {
      const reads = isJsonObject(part) && Object.keys(part).join() === 'var'
      if (reads && typeof part.var === 'string' && !hasPath(part.var, data)) return ''
      return words(resolve(part, data))
    })
    .join('')
}

/** Whether the data holds a dotted path. */
function hasPath(path: string, data: ConditionData): boolean {
  let current: JsonValue = data
  for (const part of path.split('.')) {
    if (!isJsonObject(current) || !(part in current)) return false
    current = current[part]
  }
  return true
}

/** Resolve an operator's operands. A single value is one operand; an array is the operand list. */
function argsOf(raw: JsonValue, data: ConditionData): readonly JsonValue[] {
  const operands = Array.isArray(raw) ? raw : [raw]
  return operands.map((operand) => resolve(operand, data))
}

/** Whether a value is one entry of a literal list, or a part of a text (JSON Logic `in`). */
function isIn(raw: JsonValue, data: ConditionData): boolean {
  if (!Array.isArray(raw) || raw.length !== 2) throw new Error('condition: in takes 2 operands')
  const value = resolve(raw[0], data)
  const within: JsonValue = Array.isArray(raw[1]) ? raw[1] : resolve(raw[1], data)
  if (Array.isArray(within)) return within.includes(value)
  if (typeof within === 'string' && typeof value === 'string') return within.includes(value)
  throw new Error('condition: in takes a list, or two texts')
}

/**
 * Read a dotted path from the data (S05). A missing path throws, so a rule
 * cannot read a value that the data does not have and silently compare nothing.
 */
function readVar(raw: JsonValue, data: ConditionData): JsonValue {
  if (typeof raw !== 'string') {
    throw new Error('condition: var takes the dotted path as a string')
  }
  let current: JsonValue = data
  for (const part of raw.split('.')) {
    if (!isJsonObject(current) || !(part in current)) {
      throw new Error(`condition: the var path ${raw} is not in the data`)
    }
    current = current[part]
  }
  return current
}

/** A binary comparison: exactly two operands, tested with the given predicate. */
function compare(
  operator: string,
  args: readonly JsonValue[],
  test: (a: JsonValue, b: JsonValue) => boolean
): boolean {
  requireArgs(operator, args, 2)
  return test(args[0], args[1])
}

/** A binary arithmetic operation: exactly two operands, read as numbers. */
function arithmetic(
  operator: string,
  args: readonly JsonValue[],
  operation: (a: number, b: number) => number
): number {
  requireArgs(operator, args, 2)
  return operation(Number(args[0]), Number(args[1]))
}

/** Require an exact operand count, so a mistyped rule throws instead of comparing a gap. */
function requireArgs(operator: string, args: readonly JsonValue[], count: number): void {
  if (args.length !== count) {
    throw new Error(`condition: ${operator} takes ${count} operands, got ${args.length}`)
  }
}

/** Require a minimum operand count for the variadic logic operators. */
function requireAtLeast(operator: string, args: readonly JsonValue[], count: number): void {
  if (args.length < count) {
    throw new Error(`condition: ${operator} takes at least ${count} operand`)
  }
}

/** The JSON Logic truth value: an empty array is false, everything else follows JavaScript. */
function isTruthy(value: JsonValue): boolean {
  if (Array.isArray(value)) return value.length > 0
  return Boolean(value)
}

/** A JSON object: not null and not an array. */
function isJsonObject(value: JsonValue): value is { readonly [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
