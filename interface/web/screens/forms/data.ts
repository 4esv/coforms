// What the catalog and the table of forms read beside the list itself. Each
// fact is a read of its own that fills its column when it comes.

import {
  type FlowPerformance,
  type FlowSummary,
  listInstances,
  listRoles,
  readDraft,
  readFlow,
  readFlowDiff,
  readFlowPerformance,
  readTimeline,
  type Submission,
} from '../../../client/client.js'
import { invalidate, type Query, useQuery } from '../../lib/query.js'
import { humanize } from '../../lib/words.js'
import type { Definition } from './starters.js'

/** The words about a form that a newer server adds to the list (schema: `description`, `category`). */
export type FormRow = FlowSummary & {
  readonly description?: string
  readonly category?: string
}
export const titleOf = (form: Pick<FormRow, 'slug' | 'title'>): string =>
  form.title ?? humanize(form.slug)

const MINUTES = 60_000

/** Read something for each form, four at a time. What fails is absent, and its cell says nothing. */
async function forEach<T>(
  slugs: readonly string[],
  read: (slug: string) => Promise<T>
): Promise<ReadonlyMap<string, T>> {
  const found = new Map<string, T>()
  const queue = [...slugs]
  const work = async (): Promise<void> => {
    for (let slug = queue.shift(); slug !== undefined; slug = queue.shift()) {
      try {
        found.set(slug, await read(slug))
      } catch {
        // A form that the reader may list but not measure.
      }
    }
  }
  await Promise.all([work(), work(), work(), work()])
  return found
}

const each = (name: string, slugs: readonly string[]) =>
  slugs.length === 0 ? null : ['forms', name, ...slugs]

export interface OpenWork {
  readonly open: number
  readonly overdue: number
}

/** The open requests of every form, counted from one walk over the open ones. */
export const useOpenWork = (on: boolean): Query<ReadonlyMap<string, OpenWork>> =>
  useQuery(
    on ? ['forms', 'open'] : null,
    async () => {
      const work = new Map<string, OpenWork>()
      let cursor: string | undefined
      do {
        const page = await listInstances(
          undefined,
          undefined,
          'waiting',
          undefined,
          undefined,
          undefined,
          undefined,
          200,
          cursor
        )
        for (const row of page.items as readonly Submission[]) {
          const held = work.get(row.flowSlug) ?? { open: 0, overdue: 0 }
          work.set(row.flowSlug, {
            open: held.open + 1,
            overdue: held.overdue + (row.overdue ? 1 : 0),
          })
        }
        cursor = page.nextCursor
      } while (cursor !== undefined)
      return work
    },
    { staleMs: MINUTES }
  )

/** How long the requests of each form took lately (VT-9). */
export const usePerformance = (
  slugs: readonly string[]
): Query<ReadonlyMap<string, FlowPerformance>> =>
  useQuery(each('performance', slugs), () => forEach(slugs, (slug) => readFlowPerformance(slug)), {
    staleMs: 5 * MINUTES,
  })

/** How many changes of the draft are not published yet. */
export const useUnpublished = (forms: readonly FormRow[]): Query<ReadonlyMap<string, number>> => {
  const published = new Map(forms.map((form) => [form.slug, form.publishedVersion]))
  const slugs = forms.filter((form) => form.publishedVersion !== undefined).map((form) => form.slug)
  return useQuery(
    each('unpublished', slugs),
    () =>
      forEach(
        slugs,
        async (slug) =>
          (await readFlowDiff(slug, String(published.get(slug)), 'draft')).changes.length
      ),
    { staleMs: MINUTES }
  )
}

export interface Publication {
  readonly at: number
  readonly by: string
  readonly name: string | undefined
}

/** When each form was published last, and by whom: one read for who sees every form, else one for each. */
export const usePublications = (
  all: boolean,
  slugs: readonly string[]
): Query<ReadonlyMap<string, Publication>> =>
  useQuery(
    each('publications', slugs),
    async () => {
      const read = (flow: string | undefined, limit: number) =>
        readTimeline(flow, 'config.definition.published@1', undefined, 'desc', undefined, limit)
      const entries = all
        ? await read(undefined, 500)
        : [...(await forEach(slugs, (slug) => read(slug, 1))).values()].flat()
      const last = new Map<string, Publication>()
      for (const entry of entries) {
        if (entry.flow === undefined || last.has(entry.flow) || entry.actor === undefined) continue
        last.set(entry.flow, { at: entry.at, by: entry.actor, name: entry.names?.[entry.actor] })
      }
      return last
    },
    { staleMs: MINUTES }
  )

export interface Owner {
  readonly id: string
  readonly name: string
}

/** Who may change each form, for a reader who may see the roles. */
export const useOwners = (on: boolean): Query<ReadonlyMap<string, readonly Owner[]>> =>
  useQuery(
    on ? ['forms', 'owners'] : null,
    async () => {
      const owners = new Map<string, Owner[]>()
      for (const role of await listRoles()) {
        for (const holder of role.holders) {
          const slug = /^flow:([^/*]+)$/.exec(holder.resource)?.[1]
          if (slug === undefined || !holder.scopes.includes('flow.build')) continue
          const held = owners.get(slug) ?? []
          if (held.some((owner) => owner.id === holder.principal.id)) continue
          owners.set(slug, [
            ...held,
            { id: holder.principal.id, name: holder.principal.displayName },
          ])
        }
      }
      return owners
    },
    { staleMs: 5 * MINUTES }
  )

/** The steps of each published form, for a person who looks for the right one. */
export const useDefinitions = (slugs: readonly string[]): Query<ReadonlyMap<string, Definition>> =>
  useQuery(
    each('definitions', slugs),
    () => forEach(slugs, async (slug) => (await readFlow(slug)).definition),
    { staleMs: 5 * MINUTES }
  )

/** The forms that the reader used last, the newest first. */
export const useRecentForms = (on: boolean): readonly string[] => {
  const mine = useQuery(
    on ? ['forms', 'recent'] : null,
    () =>
      listInstances(undefined, undefined, undefined, undefined, 'me', undefined, 'submitted', 25),
    { staleMs: MINUTES }
  )
  const slugs = (mine.data?.items as readonly Submission[] | undefined)?.map((row) => row.flowSlug)
  return [...new Set(slugs ?? [])].slice(0, 3)
}

/** The definition that a copy or a file holds: the draft, with what is not published yet. */
export async function readDefinition(slug: string): Promise<Definition> {
  const { definition } = await readDraft(slug)
  if (definition !== undefined) return definition
  return (await readFlow(slug)).definition
}

export const changedForms = (): void => invalidate('forms')
