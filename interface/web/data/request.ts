// One request with everything its page shows: the read of the engine, the row
// of the list for the assignees, the published form for the labels and the
// route, the history, the messages and the comments. Each part fails alone.

import type { Control, JsonValue } from '../../app/form.js'
import { fieldWords, type RouteStep, routeOf } from '../../app/format.js'
import {
  type Conversation,
  type Event,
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
import type { RequestRow } from './requests.js'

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
  /** The published definition, for the answers that its rules read. */
  readonly definition: Readonly<Record<string, unknown>>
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
  /** The row is on its way, so whom the step names is not known yet. */
  readonly rowLoading: boolean
  readonly form: PublishedForm | undefined
  /** The form is on its way, so the steps and the order of the answers are not known yet. */
  readonly formLoading: boolean
  readonly timeline: Query<readonly TimelineEntry[]>
  readonly mail: Query<readonly MailRow[]>
  readonly comments: Query<Conversation>
}

export function useRequest(id: string): RequestReads {
  const view = useQuery(['request', id, 'view'], () => readInstance(id), { staleMs: 5_000 })
  const instanceId = view.data?.instanceId
  const known = instanceId !== undefined
  const row = useQuery(known ? ['request', id, 'row'] : null, async () => {
    const find = async (state?: string): Promise<Submission | undefined> => {
      const none = undefined
      const answer = await listInstances(none, none, state, none, none, instanceId, none, 2)
      return answer.items.find((entry) => entry.id === instanceId)
    }
    // The list leaves out drafts, and a request that came back to its requester is one.
    return ((await find()) ?? (await find('draft')) ?? null) as Submission | null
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
        definition: flow.definition,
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
  const rowLoading = row.data === undefined && row.problem === undefined
  return {
    view,
    row: (row.data ?? undefined) as RequestRow | undefined,
    rowLoading,
    form: form.data,
    formLoading:
      rowLoading || (slug !== undefined && form.data === undefined && form.problem === undefined),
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
  // The engine keeps a signature beside the values, with who made it and its check (FM-8).
  const signed = new Map(view.signatures?.map((signature) => [signature.field, signature]))
  const order = new Map(form?.fields.map((field, index) => [field.key, index] as const))
  const shown = new Set(view.visible)
  const named = view.fields.filter((field) => shown.size === 0 || shown.has(field.key))
  // A signature that the read holds is shown also when no step shows its field any more.
  const known = new Set(view.fields.map((field) => field.key))
  const alone = (view.signatures ?? [])
    .filter((signature) => !known.has(signature.field))
    .map((signature) => ({ key: signature.field, control: 'signature' }) as InstanceField)
  return [...named, ...alone]
    .sort((a, b) => (order.get(a.key) ?? 1e6) - (order.get(b.key) ?? 1e6))
    .map((field: InstanceField) => {
      const words = form?.fields.find((entry) => entry.key === field.key)
      return {
        key: field.key,
        label: field.label ?? words?.label ?? humanize(field.key),
        control: field.control as Control,
        step: words?.step,
        // Who only decides reads no form; the read names the parts of the open step then.
        section: words === undefined ? partOf(view, field.key) : words.section,
        currency: field.currency ?? words?.currency,
        value:
          field.control === 'signature'
            ? (signed.get(field.key) as JsonValue | undefined)
            : values[field.key],
      }
    })
}

/**
 * Every event of a request with what it holds, for the audit log and for what
 * changed after a return. The server leaves out what the reader may not read.
 */
export const useEvents = (id: string, when: boolean): Query<readonly Event[]> =>
  useQuery(when ? ['request', id, 'log'] : null, () => readLog(id), { staleMs: 30_000 })
