// The reads of a form that somebody fills in: the form as it is published, the
// drafts of the reader, and what waits on this device only.

import type { JsonValue } from '../../app/form.js'
import type { LocalStore } from '../../app/local.js'
import {
  type InstanceView,
  listInstances,
  readFlow,
  readInstance,
  type Submission,
  type SubmissionList,
} from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { useSession } from '../lib/session.js'

/** A published form, ready to fill in. */
export interface OpenForm {
  readonly slug: string
  readonly version: number
  readonly definition: Readonly<Record<string, unknown>>
  readonly stepKey: string
  /** What the form is for, in the words of its owner. */
  readonly description: string | undefined
  /** What other systems supplied (FM-6). */
  readonly options: unknown
  readonly defaults: Readonly<Record<string, JsonValue>> | undefined
}

export function useOpenForm(slug: string | undefined, version?: number): Query<OpenForm> {
  // A version never changes. Which one is the latest does, so that is read each time.
  return useQuery(
    slug === undefined ? null : ['form', slug, version ?? 'latest', 'open'],
    async (): Promise<OpenForm> => {
      const flow = await readFlow(slug ?? '', version)
      const steps = flow.definition.steps as readonly { readonly key: string }[]
      const reads = (flow.form ?? {}) as { options?: unknown; defaults?: Record<string, JsonValue> }
      return {
        slug: flow.slug,
        version: flow.version,
        definition: flow.definition,
        stepKey: steps[0]?.key ?? '',
        description:
          typeof flow.definition.description === 'string' ? flow.definition.description : undefined,
        options: reads.options,
        defaults: reads.defaults,
      }
    },
    { staleMs: version === undefined ? 0 : 60_000 }
  )
}

/** Every draft of the reader, the newest change first. */
export const useDrafts = (): Query<SubmissionList> =>
  useQuery(['requests', 'drafts', 'mine'], () =>
    listInstances(undefined, undefined, 'draft', undefined, 'me', undefined, 'updated', 100)
  )

export const useDraftView = (id: string | null): Query<InstanceView> =>
  useQuery(id === null ? null : ['draft', id], () => readInstance(id ?? ''), { staleMs: 0 })

/** A draft that this device began and the server does not know yet. */
export interface DeviceDraft {
  readonly id: string
  readonly slug: string
  readonly at: number
  readonly values: Readonly<Record<string, JsonValue>>
}

/** What waits in the queue of this device: the drafts it began, and the ids of those with a change. */
export interface Waiting {
  readonly begun: readonly DeviceDraft[]
  readonly changed: ReadonlySet<string>
}

async function readWaiting(store: LocalStore | undefined): Promise<Waiting> {
  const begun: DeviceDraft[] = []
  const changed = new Set<string>()
  for (const operation of (await store?.pending()) ?? []) {
    const payload = operation.payload as
      | { instanceId?: string; flow?: string; values?: Record<string, JsonValue> }
      | undefined
    if (payload?.instanceId === undefined) continue
    changed.add(payload.instanceId)
    if (operation.type !== 'instance.started@1' || payload.flow === undefined) continue
    const held = await store?.readDraft(payload.instanceId)
    begun.push({
      id: payload.instanceId,
      slug: payload.flow,
      at: Number(operation.at),
      values: (held?.values ?? payload.values ?? {}) as Record<string, JsonValue>,
    })
  }
  return { begun, changed }
}

export function useWaiting(): Query<Waiting> {
  const { sync } = useSession()
  return useQuery(['drafts', 'waiting'], () => readWaiting(sync.store), { staleMs: 0 })
}

/** The form of a draft that this device holds, for a page that opens without a connection. */
export function useHeldSlug(
  id: string,
  slugs: readonly string[] | undefined
): Query<string | null> {
  const { store } = useSession().sync
  return useQuery(slugs === undefined ? null : ['drafts', 'slug', id], async () => {
    if ((await store?.readDraft(id)) === undefined) return null
    for (const slug of slugs ?? []) if ((await store?.draftOf(slug)) === id) return slug
    return null
  })
}

/** The draft that an address names, by its id or its number. */
export const draftNamed = (list: SubmissionList | undefined, id: string): Submission | undefined =>
  list?.items.find((row) => row.id === id || row.number === id)
