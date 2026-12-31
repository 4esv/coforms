// A list of options from what a person pasted: lines, or the first column of a
// table, without bullets, numbers and repeats. And what follows an option that
// gets another name. Pure.

import type { BuilderModel, Condition } from '../../../../app/builder/model.js'

export function linesOf(text: string): readonly string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => (line.split('\t')[0] ?? '').replace(/^\s*(?:[-*•‣]|\d{1,2}[.)])\s+/, '').trim())
    .filter((line) => line !== '')
  return [...new Set(lines)]
}

/** Put pasted lines in the place of one row, or after it when it has words. */
export function pasteOptions(
  rows: readonly string[],
  at: number,
  lines: readonly string[]
): readonly string[] {
  const before = rows.slice(0, at)
  const own = rows[at] ?? ''
  const fresh = own.trim() === '' || /^Option \d+$/.test(own)
  const after = rows.slice(at + 1).filter((row) => !fresh || !/^Option \d+$/.test(row))
  const held = [...before, ...(fresh ? [] : [own])]
  return [...held, ...lines.filter((line) => ![...held, ...after].includes(line)), ...after]
}

/**
 * Whether a person gave the option of a row another name while they were in it.
 * A row that was removed, moved or emptied has another option in its place.
 */
export const optionRenamed = (
  before: readonly string[],
  now: readonly string[],
  from: string,
  to: string
): boolean =>
  to !== '' &&
  before.length === now.length &&
  before.includes(from) &&
  !before.includes(to) &&
  !now.includes(from) &&
  now.includes(to)

/**
 * Give an option its new name wherever the form compares the field with it:
 * the conditions of steps, parts and fields, and the default value. Without
 * this another spelling would change the route and say nothing.
 */
export function renameOption(model: BuilderModel, key: string, from: string, to: string): void {
  const swap = <T>(value: T): T | string => (value === from ? to : value)
  const follow = (condition: Condition): Condition => {
    switch (condition.kind) {
      case 'compare': {
        const { left, right } = condition
        if (left !== key) return condition
        return { ...condition, right: Array.isArray(right) ? right.map(swap) : swap(right) }
      }
      case 'group':
        return { ...condition, items: condition.items.map(follow) }
      case 'not':
        return { ...condition, item: follow(condition.item) }
      case 'json':
        return condition
    }
  }
  for (const step of model.steps) {
    if (step.skipWhen !== undefined) step.skipWhen = follow(step.skipWhen)
    for (const rule of step.rules) rule.when = follow(rule.when)
    for (const part of step.parts)
      if (part.skipWhen !== undefined) part.skipWhen = follow(part.skipWhen)
    for (const field of step.fields) {
      if (field.key !== key || field.raw?.default === undefined) continue
      const { default: held } = field.raw
      field.raw = { ...field.raw, default: Array.isArray(held) ? held.map(swap) : swap(held) }
    }
  }
}
