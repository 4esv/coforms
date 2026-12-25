// Issue #296, FM-5, FM-4, I6, I9, ADR 0008: make a definition's TypeScript rules
// ready to run, once, when a person pushes it.
//
// The push parses every rule, so a syntax error is refused at once with its
// position, and erases the types. The JavaScript is stored beside the source
// as `js` only when the types made it differ. A published version therefore
// carries what runs: the server, a browser and a later release of Node with a
// different eraser all run the same text (I6). A `js` in a pushed file is
// never trusted: it is made from `ts` again.

import { isTsNode, partSkipName, RuleFailed, ruleName, skipName, type TsNode } from './condition.js'
import { type FlowDefinition, type FlowStep, fieldsOf, type JsonValue } from './definition.js'
import { furthest, ruleForm, SandboxError, wrap } from './sandbox.js'

/** Replace the types of a TypeScript text with spaces, so that every position stays. It throws on a syntax error. */
export type EraseTypes = (source: string) => string

const MAX_LABEL = 200

/**
 * How many TypeScript rules one definition may hold. Each has its own fuel, and
 * a read runs those of its step one after the other, so without a limit one
 * published flow could keep the server busy for minutes.
 */
export const MAX_TS_RULES = 40

/** How large a definition may be. A merge and a print take a time that grows faster than its size. */
export const MAX_STEPS = 200
export const MAX_FIELDS = 2000

/** Whether a definition holds a TypeScript rule, so a command knows to load the sandbox. */
export function hasTsRules(definition: FlowDefinition): boolean {
  let found = false
  mapRules(definition, (node) => {
    found = true
    return node
  })
  return found
}

/**
 * Check and prepare every `ts` node of a definition. It throws `RuleFailed`
 * with the rule and the position. A definition without one comes back as it is.
 */
export function compileRules(
  definition: FlowDefinition,
  erase: EraseTypes | null = installedEraser()
): FlowDefinition {
  const fields = definition.steps.reduce((sum, step) => sum + fieldsOf(step).length, 0)
  if (definition.steps.length > MAX_STEPS || fields > MAX_FIELDS) {
    throw new Error(`a definition holds at most ${MAX_STEPS} steps and ${MAX_FIELDS} fields`)
  }
  let count = 0
  return mapRules(definition, (node) => {
    count += 1
    if (count > MAX_TS_RULES) {
      throw new SandboxError(`a definition holds at most ${MAX_TS_RULES} TypeScript rules`)
    }
    return compileNode(node, erase)
  })
}

function mapRules(definition: FlowDefinition, change: (node: TsNode) => JsonValue): FlowDefinition {
  const steps = definition.steps.map((step): FlowStep => {
    const skipWhen =
      step.skipWhen === undefined ? undefined : inRule(skipName(step), step.skipWhen, change)
    const rules = step.rules?.map((rule, index) => {
      const when = inRule(ruleName(step, index), rule.when, change)
      return when === rule.when ? rule : { ...rule, when }
    })
    const parts = step.parts?.map((part) => {
      if (part.skipWhen === undefined) return part
      const when = inRule(partSkipName(step, part), part.skipWhen, change)
      return when === part.skipWhen ? part : { ...part, skipWhen: when }
    })
    const same =
      skipWhen === step.skipWhen &&
      (rules ?? []).every((rule, i) => rule === step.rules?.[i]) &&
      (parts ?? []).every((part, i) => part === step.parts?.[i])
    if (same) return step
    return {
      ...step,
      ...(skipWhen === undefined ? {} : { skipWhen }),
      ...(rules === undefined ? {} : { rules }),
      ...(parts === undefined ? {} : { parts }),
    }
  })
  return steps.every((step, index) => step === definition.steps[index])
    ? definition
    : { ...definition, steps }
}

function inRule(rule: string, tree: JsonValue, change: (node: TsNode) => JsonValue): JsonValue {
  try {
    return mapTree(tree, change)
  } catch (error) {
    throw RuleFailed.of(rule, error)
  }
}

/** Change every `ts` node of one tree, and keep the identity of a part without one. */
function mapTree(tree: JsonValue, change: (node: TsNode) => JsonValue): JsonValue {
  if (Array.isArray(tree)) {
    const items = tree.map((item: JsonValue) => mapTree(item, change))
    return items.every((item, index) => item === tree[index]) ? tree : items
  }
  if (typeof tree !== 'object' || tree === null) return tree
  if (isTsNode(tree)) return change(tree)
  const entries = Object.entries(tree as Readonly<Record<string, JsonValue>>)
  const next = entries.map(([key, value]) => [key, mapTree(value, change)] as const)
  return next.every(([, value], index) => value === entries[index][1])
    ? tree
    : Object.fromEntries(next)
}

function compileNode(node: TsNode, erase: EraseTypes | null): JsonValue {
  if (node.label !== undefined && (node.label.trim() === '' || node.label.length > MAX_LABEL)) {
    throw new SandboxError(`a label has 1 to ${MAX_LABEL} characters`)
  }
  const js = erase === null ? node.ts : eraseRule(node.ts, erase)
  if (js.trim() === '') throw new SandboxError('the source is empty')
  if (ruleForm(js) === 'body' && !/\breturn\b/.test(js)) {
    throw new SandboxError('a rule with statements needs a return')
  }
  const next: Record<string, JsonValue> = { ts: node.ts }
  if (js !== node.ts) next.js = js
  if (node.label !== undefined) next.label = node.label
  return next
}

/** Erase a rule that reads as one expression, or else as a function body. */
function eraseRule(source: string, erase: EraseTypes): string {
  const attempt = (form: 'expression' | 'body'): string => {
    const [before, after] = wrap('\0', form).split('\0')
    const text = wrap(source, form)
    const erased = erase(text)
    const inner = text.length - before.length - after.length
    if (erased.length !== text.length) throw new Error('the eraser moved the source')
    const js = erased.slice(before.length, before.length + inner)
    return js === text.slice(before.length, before.length + inner) ? source : js
  }
  try {
    return attempt('expression')
  } catch (first) {
    try {
      return attempt('body')
    } catch (second) {
      throw new SandboxError(furthest(positionOf(first), positionOf(second)))
    }
  }
}

/** The position that Node puts at the head of the stack: the line, its text and a caret below. */
function positionOf(error: unknown): { message: string; line: number; column: number } {
  if (!(error instanceof Error)) return { message: String(error), line: 1, column: 1 }
  const at = /^[^\n]*:(\d+)\n[\s\S]*?\n( *)\^/.exec(error.stack ?? '')
  const line = Math.max(1, Number(at?.[1] ?? 2) - 1)
  return { message: error.message, line, column: (at?.[2].length ?? 0) + 1 }
}

/**
 * The type eraser of Node, or null in a browser, which has none. Without
 * one a rule must be JavaScript already, and one with types is a syntax error.
 */
function installedEraser(): EraseTypes | null {
  const strip = globalThis.process?.getBuiltinModule?.('node:module')?.stripTypeScriptTypes
  if (strip === undefined) return null
  return (source) => strip(source, { mode: 'strip' })
}
