// One request with everything its page shows: the read of the engine, the row
// of the list for the assignees, the published form for the labels and the
// route, the history, the messages and the comments. Each part fails alone.

import { useMemo } from 'react'
import type { Control, JsonValue } from '../../app/form.js'
import { fieldWords, type RouteStep, routeOf } from '../../app/format.js'
import {
  type Conversation,
  type Event,
  type InboxItem,
  type InstanceField,
  type InstanceReader,
  type InstanceView,
  listInstanceReaders,
  listInstances,
  type MailRow,
  markCommentsSeen,
  readComments,
  readFlow,
  readInstance,
  readInstanceMail,
  readInstanceTimeline,
  readLog,
  type Submission,
  type TimelineEntry,
} from '../../client/client.js'
import { type Query, useQuery } from '../lib/query.js'
import { humanize } from '../lib/words.js'
import { type RequestRow, useInboxItems } from './requests.js'

/** One field of the published form, with the step that shows it first. */
export interface FormFieldWords {
  readonly key: string
  readonly label: string
  readonly control: Control
  readonly step: string
  /** ISO 4217, when the form names one for the amount. */
  readonly currency?: string | undefined
  /** The part of the step that holds it, when the form has parts. */
  readonly section: string | undefined
}

export interface PublishedForm {
  readonly title: string | undefined
  readonly route: readonly RouteStep[]
  readonly fields: readonly FormFieldWords[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The fields of a definition in order, each under the step that names it first. */
function fieldsOf(definition: Readonly<Record<string, unknown>>): readonly FormFieldWords[] {
  const words = fieldWords(definition)
  const found = new Map<string, FormFieldWords>()
  const steps = Array.isArray(definition.steps) ? definition.steps.filter(isRecord) : []
  for (const step of steps) {
    const groups = Array.isArray(step.sections) ? step.sections.filter(isRecord) : [step]
    for (const group of groups) {
      for (const field of Array.isArray(group.fields) ? group.fields.filter(isRecord) : []) {
        const key = String(field.key)
        if (found.has(key)) continue
        found.set(key, {
          key,
          label: words.get(key)?.label ?? key,
          control: (words.get(key)?.control ?? 'text') as Control,
          step: String(step.key),
          currency: typeof field.currency === 'string' ? field.currency : undefined,
          section:
            group === step
              ? undefined
              : typeof group.label === 'string'
                ? group.label
                : humanize(String(group.key ?? '')),
        })
      }
    }
  }
  return [...found.values()]
}

export interface RequestReads {
  readonly view: Query<InstanceView>
  readonly row: RequestRow | undefined
  readonly form: PublishedForm | undefined
  readonly timeline: Query<readonly TimelineEntry[]>
  readonly mail: Query<readonly MailRow[]>
  readonly comments: Query<Conversation>
}

export function useRequest(id: string): RequestReads {
  const view = useQuery(['request', id, 'view'], () => readInstance(id), { staleMs: 5_000 })
  const instanceId = view.data?.instanceId
  const known = instanceId !== undefined
  const row = useQuery(known ? ['request', id, 'row'] : null, async () => {
    const answer = await listInstances(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      instanceId,
      undefined,
      2
    )
    return (answer.items.find((entry) => entry.id === instanceId) ?? null) as Submission | null
  })
  const slug = row.data?.flowSlug
  const version = row.data?.version
  const form = useQuery(
    slug === undefined ? null : ['form', slug, version],
    async (): Promise<PublishedForm> => {
      const flow = await readFlow(slug ?? '', version)
      return {
        title: undefined,
        route: routeOf(flow.definition),
        fields: fieldsOf(flow.definition),
      }
    },
    { staleMs: 600_000 }
  )
  const timeline = useQuery(known ? ['request', id, 'timeline'] : null, () =>
    readInstanceTimeline(instanceId ?? id)
  )
  const mail = useQuery(known ? ['request', id, 'mail'] : null, () =>
    readInstanceMail(instanceId ?? id)
  )
  const comments = useQuery(known ? ['request', id, 'comments'] : null, () =>
    readComments(instanceId ?? id)
  )
  return {
    view,
    row: (row.data ?? undefined) as RequestRow | undefined,
    form: form.data,
    timeline,
    mail,
    comments,
  }
}

/** The people who may read a request, for the picker after an @. */
export const useReaders = (id: string, when: boolean): readonly InstanceReader[] =>
  useQuery(when ? ['request', id, 'readers'] : null, () => listInstanceReaders(id), {
    staleMs: 120_000,
  }).data ?? []

export const markSeen = (id: string, seq: number): void => {
  void markCommentsSeen({ seq }, id).catch(() => undefined)
}

/** One answer of a request, ready to show. */
export interface Answer {
  readonly key: string
  readonly label: string
  readonly control: Control
  readonly step: string | undefined
  readonly section: string | undefined
  readonly currency: string | undefined
  readonly value: JsonValue | undefined
}

function partOf(view: InstanceView, field: string): string | undefined {
  const part = view.sections?.find((section) => section.fields.includes(field))
  return part === undefined ? undefined : (part.label ?? humanize(part.key))
}

/**
 * The answers that the read makes visible, in the order of the form. A field
 * that the read does not name is not there: the page never says that it exists.
 */
export function answersOf(view: InstanceView, form: PublishedForm | undefined): readonly Answer[] {
  const values = view.values as Readonly<Record<string, JsonValue>>
  const order = new Map(form?.fields.map((field, index) => [field.key, index] as const))
  const shown = new Set(view.visible)
  const named = view.fields.filter((field) => shown.size === 0 || shown.has(field.key))
  return [...named]
    .sort((a, b) => (order.get(a.key) ?? 1e6) - (order.get(b.key) ?? 1e6))
    .map((field: InstanceField) => {
      const words = form?.fields.find((entry) => entry.key === field.key)
      return {
        key: field.key,
        label: field.label ?? words?.label ?? field.key,
        control: field.control as Control,
        step: words?.step,
        // Who only decides reads no form; the read names the parts of the open step then.
        section: words === undefined ? partOf(view, field.key) : words.section,
        currency: field.currency ?? words?.currency,
        value: values[field.key],
      }
    })
}

/**
 * Every event of a request with what it holds, for the audit log and for what
 * changed after a return. The server leaves out what the reader may not read.
 */
export const useEvents = (id: string, when: boolean): Query<readonly Event[]> =>
  useQuery(when ? ['request', id, 'log'] : null, () => readLog(id), { staleMs: 30_000 })

/** What waits for the reader, each request once, the one due first in front. */
export function useQueue(): readonly InboxItem[] | undefined {
  const items = useInboxItems()
  return useMemo(
    () =>
      items
        ?.filter((item, at) => items.findIndex((e) => e.instanceId === item.instanceId) === at)
        .filter((item) => item.state !== 'draft')
        .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)),
    [items]
  )
}

/** The request that waits for the reader next, and how many wait in all. */
export function useNextTask(
  except: string
): { readonly item: InboxItem | undefined; readonly left: number } | undefined {
  const queue = useQueue()?.filter((item) => item.instanceId !== except)
  return queue === undefined ? undefined : { item: queue[0], left: queue.length }
}
