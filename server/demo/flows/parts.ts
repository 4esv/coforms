// Issue #295, DE-4, FM-1, FM-3: the small pieces that the demo flows share.

import type { Field, FlowDefinition, Section } from '../../../engine/definition.js'
import type { Transitions } from '../../../engine/transitions.js'
import type { Cast, PersonKey } from '../people.js'

/** One flow of the demo organization. */
export type DemoFlow = {
  readonly key: string
  readonly title: string
  /** The flow owner: gets the alerts, reassigns and cancels. */
  readonly owner: PersonKey
  readonly definition: (cast: Cast) => FlowDefinition
  /** An earlier version, so the change feed and the diff have something to show. */
  readonly earlier?: (cast: Cast) => FlowDefinition
}

/** A rejection ends the submission and says why (WF-2, ADR 0018). */
export const REJECTION: Transitions = { reject: { end: 'rejected', comment: 'required' } }

/** One day in minutes, the unit of a reminder and a deadline. */
export const DAY = 24 * 60

/**
 * Fields of an earlier step, shown again for the person who decides. The step
 * leaves them out of `editable`, so they are read-only, and nothing requires
 * them a second time.
 */
export function shown(fields: readonly Field[]): readonly Field[] {
  return fields
    .filter((field) => field.control !== 'static')
    .map(({ required: _required, default: _default, ...field }) => field)
}

/** A section of an earlier step, shown again. */
export function shownSection(section: Section): Section {
  return { ...section, fields: shown(section.fields) }
}

/** The keys that a person can fill in: every field except the static text. */
export function keysOf(...sections: readonly Section[]): readonly string[] {
  return sections
    .flatMap((section) => section.fields)
    .filter((field) => field.control !== 'static')
    .map((field) => field.key)
}

/** The account codes of the museum. */
export const BUDGET_CODES = [
  '1100 Exhibits',
  '1200 Collections care',
  '2100 Schools and learning',
  '2200 Visitor services',
  '3100 Building and safety',
  '4000 Office and administration',
] as const
