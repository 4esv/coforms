import { conditionText } from '../engine/cases.js'
import type { JsonValue } from '../engine/definition.js'
import { listed } from '../engine/wording.js'
import type { DryRunResult, TrackerPart, TrackerStep } from '../interface/client/client.js'

// Issue #317, S20, WF-6, ADR 0037: the lines about the parts of a step. A
// command names a part by its key, because `--part` takes the key.

const keysOf = (parts: readonly TrackerPart[], state: TrackerPart['state']): readonly string[] =>
  parts.flatMap((part) => (part.state === state ? [part.key] : []))

/** "2 of 3 parts approved, waits for registrar" (S20). A part that does not apply does not count. */
export function partsText(step: TrackerStep): string {
  const parts = step.parts ?? []
  const approved = keysOf(parts, 'approved').length
  const waiting = keysOf(parts, 'waiting')
  const counted = `${approved} of ${step.required ?? parts.length} parts approved`
  return waiting.length === 0 ? counted : `${counted}, waits for ${listed(waiting, 'and')}`
}

/** One line for each part: what came of it, how many people approved, and who it waits for. */
export function partLines(step: TrackerStep): readonly string[] {
  return (step.parts ?? []).map((part) => {
    const { key, state, required = 1, approvals = 0, pending = [], condition } = part
    const detail = [
      ...(state === 'waiting' && required > 1 ? [`${approvals} of ${required} approve`] : []),
      ...(part.unroutable === true ? ['too few people can decide'] : []),
      ...(pending.length > 0 ? [`waits for ${pending.join(', ')}`] : []),
      ...(condition === undefined ? [] : [`when ${conditionText(condition as JsonValue)}`]),
    ]
    const words = part.notNeeded === true ? 'not needed as it stands' : state
    return `    ${key}: ${words}${detail.length === 0 ? '' : ` (${detail.join('; ')})`}`
  })
}

/** The parts that a dry run leaves out, as the rows of its table (FM-5). */
export function skippedPartsOf(
  completions: DryRunResult['completions']
): readonly { readonly step: string; readonly condition: unknown }[] {
  return (completions ?? []).flatMap(({ step, parts = [] }) =>
    parts.flatMap(({ key, condition }) =>
      condition === undefined ? [] : [{ step: `${step}/${key}`, condition }]
    )
  )
}
