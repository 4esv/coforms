// Issue #317, S20, WF-6, ADR 0037: the edits of a step whose parts decide side
// by side. Pure, on the model that `edit` hands out; the server decides
// whether the draft stands (A9).

import { keyFrom, wordsOf } from './edits.js'
import {
  type BuilderPart,
  type BuilderStep,
  positiveMinutes,
  splitList,
  targetsOfStep,
} from './model.js'

/** What people read for a part: its label, else its key in words. */
export const nameOfPart = (part: { readonly key: string; readonly label: string }): string =>
  part.label.trim() === '' ? wordsOf(part.key) : part.label.trim()

export const partOf = (step: BuilderStep, key: string): BuilderPart | undefined =>
  step.parts.find((part) => part.key === key)

function blankPart(step: BuilderStep, name: string): BuilderPart {
  return {
    key: keyFrom(
      name.toLowerCase(),
      step.parts.map((part) => part.key)
    ),
    label: name,
    targets: [],
    completion: '',
    skipWhen: undefined,
    fields: '',
    reminderMinutes: '',
    deadlineMinutes: '',
    escalationTargets: '',
  }
}

/** The next name that no part has: "Part 3". */
function freeName(step: BuilderStep): string {
  const names = new Set(step.parts.map(nameOfPart))
  let number = step.parts.length + 1
  while (names.has(`Part ${number}`)) number += 1
  return `Part ${number}`
}

/** Add a part at the end. Returns its key. */
export function addPart(step: BuilderStep, name = freeName(step)): string {
  const part = blankPart(step, name)
  step.parts.push(part)
  return part.key
}

/**
 * Let several parts decide on a step. Who acts on it now becomes the first
 * part, with the same rule, so nobody loses the step; the second one waits for
 * its people. Returns the key of the first part.
 */
export function divideStep(step: BuilderStep): string {
  if (step.parts.length > 0) return step.parts[0]?.key ?? ''
  const first = blankPart(step, 'Part 1')
  step.parts = [{ ...first, targets: [...step.targets], completion: step.completion }]
  step.targets = []
  step.completion = ''
  step.takeover = ''
  step.idleMinutes = ''
  addPart(step)
  return first.key
}

/**
 * Make one step of its parts again. Everybody who acted on a part acts on the
 * step, and as many of them approve as the parts asked for together.
 */
export function uniteStep(step: BuilderStep): void {
  if (step.parts.length === 0) return
  const all = step.parts.some((part) => part.completion === 'all')
  const needed = step.parts.reduce((sum, part) => sum + (positiveMinutes(part.completion) ?? 1), 0)
  const added = step.parts.flatMap((part) => splitList(part.escalationTargets))
  step.targets = [...targetsOfStep(step)]
  step.completion = all ? 'all' : String(needed)
  step.escalationTargets = [...new Set([...splitList(step.escalationTargets), ...added])].join(', ')
  step.parts = []
}

/** Take a part away. The last but one makes the step a plain one again, since one part is no parts. */
export function removePart(step: BuilderStep, key: string): void {
  step.parts = step.parts.filter((part) => part.key !== key)
  const [last] = step.parts
  if (last === undefined || step.parts.length > 1) return
  step.targets = [...last.targets]
  step.completion = last.completion
  step.skipWhen ??= last.skipWhen
  if (last.deadlineMinutes !== '') step.deadlineMinutes = last.deadlineMinutes
  if (last.reminderMinutes !== '') step.reminderMinutes = last.reminderMinutes
  if (last.escalationTargets !== '') step.escalationTargets = last.escalationTargets
  step.parts = []
}

export function movePart(step: BuilderStep, key: string, by: -1 | 1): void {
  const at = step.parts.findIndex((part) => part.key === key)
  const to = at + by
  const [part] = at === -1 || to < 0 || to >= step.parts.length ? [] : step.parts.splice(at, 1)
  if (part !== undefined) step.parts.splice(to, 0, part)
}

/**
 * Give a part another name. Only a part that no request has seen gets another
 * key with it: the requests that wait name their part by its key (I13).
 */
export function renamePart(step: BuilderStep, key: string, text: string): string {
  const part = partOf(step, key)
  const name = text.trim()
  if (part === undefined || name === '') return key
  if (part.raw === undefined) {
    const others = step.parts.filter((one) => one !== part).map((one) => one.key)
    part.key = keyFrom(name.toLowerCase(), others) || key
  }
  part.label = name
  return part.key
}
