// The reads behind the reports (SCREENS.md 3.8). The server counts every form
// over a period and the one before it, or one form in detail (VT-9); this module
// asks, and reads the requests behind a number, so that every number opens them.

import {
  type FlowPerformance,
  listInstances,
  type Report,
  readFlow,
  readFlowPerformance,
  readReport,
  type Submission,
} from '../../client/client.js'
import { type Query, readOnce, useQuery } from '../lib/query.js'
import { humanize } from '../lib/words.js'

const DAY = 86_400_000

/** A period: from `from` up to and without `to`. Days are days in UTC, as the server counts them. */
export interface Period {
  readonly from: number
  readonly to: number
}

/** How many versions a report reads at a time. */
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
  // A request that came back to the reader was submitted, though it is a draft again.
  if (!cut) await pages('draft')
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

const spanKey = (period: Period, before: Period): readonly number[] => [
  period.from,
  period.to,
  before.from,
  before.to,
]

/** Every form over a period and over the one to compare with, in one read of the server. */
export const useOverview = (period: Period, before: Period): Query<Report> =>
  useQuery(
    ['reports', 'overview', ...spanKey(period, before)],
    () =>
      readReport(
        day(period.from),
        day(period.to - DAY),
        undefined,
        day(before.from),
        day(before.to - DAY)
      ),
    { keep: true, staleMs: 60_000 }
  )

/** The requests behind a number, read when somebody opens it. */
export const useListed = (from: number, form: string | undefined, on: boolean): Query<Listed> =>
  useQuery(on ? ['reports', 'listed', from, form] : null, () => readRows(from, form), {
    staleMs: 60_000,
  })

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
