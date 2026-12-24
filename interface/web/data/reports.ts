// The reads behind the reports (SCREENS.md 3.8). The server counts one form over
// a period (VT-9); this module asks for the period, for the one before it, and
// for the requests that the numbers count, so that every number can open them.

import {
  type FlowPerformance,
  listFlows,
  listInstances,
  readFlow,
  readFlowPerformance,
  type Submission,
} from '../../client/client.js'
import { problemOf } from '../lib/errors.js'
import { type Query, readOnce, useQuery } from '../lib/query.js'
import { humanize } from '../lib/words.js'

const DAY = 86_400_000

/** A period: from `from` up to and without `to`. Days are days in UTC, as the server counts them. */
export interface Period {
  readonly from: number
  readonly to: number
}

/** The most forms that one overview reads, and how many at a time. */
export const MOST_FORMS = 20
const AT_ONCE = 4
/** The most requests that a report lists; what it counts has no such limit. */
export const MOST_REQUESTS = 2000

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)
const read = (slug: string, period: Period, version?: number): Promise<FlowPerformance> =>
  readFlowPerformance(slug, day(period.from), day(period.to - DAY), version)

/** What a report needs from a definition: the name of a step, and whether it has a due time. */
export interface StepFacts {
  readonly key: string
  readonly label: string
  readonly timed: boolean
}

async function stepsOf(slug: string): Promise<readonly StepFacts[]> {
  const { definition } = await readOnce(['form', slug, 'published'], () => readFlow(slug), 300_000)
  const steps = (definition as { steps?: readonly Record<string, unknown>[] }).steps ?? []
  return steps.map((step) => ({
    key: String(step.key),
    label: typeof step.label === 'string' ? step.label : humanize(String(step.key)),
    timed: typeof step.deadlineMinutes === 'number',
  }))
}

/** One form over a period and over the one before it. */
export interface FormReport {
  readonly slug: string
  readonly title: string
  readonly now: FlowPerformance
  readonly before: FlowPerformance
  readonly steps: readonly StepFacts[]
}

async function readForm(
  slug: string,
  title: string,
  period: Period,
  before: Period,
  version?: number
): Promise<FormReport> {
  const [now, earlier, steps] = await Promise.all([
    read(slug, period, version),
    read(slug, before, version),
    // The name of a step is worth a read, never a page that fails.
    stepsOf(slug).catch(() => []),
  ])
  return { slug, title: now.title ?? title, now, before: earlier, steps }
}

/** The requests that the numbers count: all that changed since a day, and all that are open. */
export interface Listed {
  readonly rows: readonly Submission[]
  /** There are more than the report lists. */
  readonly cut: boolean
}

async function readRows(from: number, form?: string): Promise<Listed> {
  const rows = new Map<string, Submission>()
  let cut = false
  const pages = async (state?: string, since?: string): Promise<void> => {
    let cursor: string | undefined
    do {
      const page = await listInstances(
        form,
        undefined,
        state,
        undefined,
        undefined,
        undefined,
        'submitted',
        200,
        cursor,
        undefined,
        undefined,
        undefined,
        undefined,
        since
      )
      for (const row of page.items) rows.set(row.id, row)
      cursor = page.nextCursor
      if (cursor !== undefined && rows.size >= MOST_REQUESTS) {
        cut = true
        return
      }
    } while (cursor !== undefined)
  }
  // A request that finished in the period changed in it or later.
  await pages(undefined, day(from))
  if (!cut) await pages('waiting')
  return { rows: [...rows.values()], cut }
}

/** Run some reads, a few at a time, and keep the order of their answers. */
export async function several<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<readonly R[]> {
  const answers: R[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const at = next
      next += 1
      answers[at] = await run(items[at] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return answers
}

export interface Overview extends Listed {
  readonly forms: readonly FormReport[]
  /** The reader may open more forms than one overview reads. */
  readonly more: number
}

const spanKey = (period: Period, before: Period): readonly number[] => [
  period.from,
  period.to,
  before.from,
  before.to,
]

/** Every form that the reader may see numbers of. A form without a request for them is left out. */
export function useOverview(period: Period, before: Period): Query<Overview> {
  return useQuery(
    ['reports', 'overview', ...spanKey(period, before)],
    async () => {
      const [flows, listed] = await Promise.all([
        readOnce(['forms'], listFlows),
        readRows(before.from),
      ])
      const forms = await several(flows.slice(0, MOST_FORMS), AT_ONCE, async (flow) => {
        try {
          return await readForm(flow.slug, flow.title ?? humanize(flow.slug), period, before)
        } catch (error: unknown) {
          const { kind } = problemOf(error)
          // A form that the reader may not read the numbers of is not a failure of the page.
          if (kind === 'no-access' || kind === 'not-found') return undefined
          throw error
        }
      })
      return {
        ...listed,
        forms: forms
          .filter((form) => form !== undefined)
          .filter((form) => form.now.versions.length > 0)
          .sort((a, b) => a.title.localeCompare(b.title)),
        more: Math.max(0, flows.length - MOST_FORMS),
      }
    },
    { keep: true, staleMs: 60_000 }
  )
}

export interface OneForm extends FormReport, Listed {
  /** Each version that has requests, the newest first, over the same period. */
  readonly versions: readonly { readonly version: number; readonly read: FlowPerformance }[]
}

/** The most versions that a report compares. */
const VERSIONS = 4

export function useFormReport(
  slug: string,
  period: Period,
  before: Period,
  version: number | undefined
): Query<OneForm> {
  return useQuery(
    ['reports', 'form', slug, ...spanKey(period, before), version],
    async () => {
      const [form, listed] = await Promise.all([
        readForm(slug, humanize(slug), period, before, version),
        readRows(before.from, slug),
      ])
      const compared = form.now.versions.length < 2 ? [] : form.now.versions.slice(0, VERSIONS)
      const versions = await several(compared, AT_ONCE, async (entry) => ({
        version: entry.version,
        read: await read(slug, period, entry.version),
      }))
      return {
        ...form,
        versions,
        cut: listed.cut,
        rows:
          version === undefined
            ? listed.rows
            : listed.rows.filter((row) => row.version === version),
      }
    },
    { keep: true, staleMs: 60_000 }
  )
}

/** The open requests that wait for one person: held, or free to claim. */
export function useOpenOf(person: string | undefined, form?: string): Query<readonly Submission[]> {
  return useQuery(person === undefined ? null : ['reports', 'person', person, form], async () => {
    const page = await listInstances(
      form,
      undefined,
      'waiting',
      undefined,
      undefined,
      undefined,
      'due',
      200,
      undefined,
      undefined,
      person
    )
    return page.items
  })
}
