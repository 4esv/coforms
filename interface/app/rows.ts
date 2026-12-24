// Issue #290, VT-1, VT-7: the facts a list row shows next to an inbox item:
// the form's title, its steps with their states, who started it and since
// when it waits. The submission list answers them in one read; where it is
// not served, the published form still gives the title and the steps.

import * as client from '../client/client.js'
import { type FlowSummary, listFlows, readFlow } from '../client/client.js'
import { routeOf } from './format.js'
import type { Person } from './ui.js'

export interface RowStep {
  readonly key: string
  readonly state: string
}

/** One submission, as the list of VT-7 answers it. */
export interface Row {
  readonly id: string
  readonly flowSlug: string
  readonly flowTitle?: string
  readonly starter?: Person
  readonly state: string
  readonly currentStep?: string
  readonly steps: readonly RowStep[]
  readonly holder?: Person
  readonly assignees?: readonly Person[]
  /** How many people may act; more than `assignees` names when the list is long. */
  readonly assigneeCount?: number
  readonly stepSince?: number
  readonly submittedAt?: number
  readonly dueAt?: number
  readonly doneAt?: number
  /** How often a step sent it back (WF-3). */
  readonly revisions?: number
}

interface RowQuery {
  readonly state?: string
  readonly starter?: string
  readonly q?: string
  readonly sort?: string
  readonly limit?: number
}

/** The submissions that a query names, or undefined where the list is not served. */
export async function readRows(query: RowQuery): Promise<readonly Row[] | undefined> {
  const list = (client as Readonly<Record<string, unknown>>).listInstances
  if (typeof list !== 'function') return undefined
  try {
    const answer = (await list(
      undefined,
      undefined,
      query.state,
      undefined,
      query.starter,
      query.q,
      query.sort,
      query.limit
    )) as { readonly items?: unknown }
    return Array.isArray(answer.items) ? (answer.items as readonly Row[]) : undefined
  } catch {
    return undefined
  }
}

/** The steps of a published form by slug; a form the reader may not open gives none. */
export async function readSteps(
  slugs: readonly string[]
): Promise<ReadonlyMap<string, readonly string[]>> {
  const steps = new Map<string, readonly string[]>()
  await Promise.all(
    [...new Set(slugs)].map(async (slug) => {
      try {
        const flow = await readFlow(slug)
        steps.set(
          slug,
          routeOf(flow.definition).map((step) => step.key)
        )
      } catch {
        // The row then shows its own step alone.
      }
    })
  )
  return steps
}

/** The titles of the forms the reader may see, by slug. */
export async function readTitles(): Promise<ReadonlyMap<string, FlowSummary>> {
  try {
    return new Map((await listFlows()).map((flow) => [flow.slug, flow]))
  } catch {
    return new Map()
  }
}

/** The states of a route when only its current step is known. */
export function stepsUntil(
  keys: readonly string[],
  current: string | undefined,
  state: string
): readonly RowStep[] {
  const at = current === undefined ? keys.length : keys.indexOf(current)
  return keys.map((key, index) => ({
    key,
    state: index < at ? 'completed' : index === at ? state : 'not-reached',
  }))
}
