// `/drafts/:id`: a draft that waits, on this device or with the server, and a
// request that came back for changes.

import { type ReactNode, useEffect, useState } from 'react'
import type { InstanceView } from '../../../client/client.js'
import {
  draftNamed,
  type OpenForm,
  useDrafts,
  useDraftView,
  useHeldSlug,
  useOpenForm,
  useWaiting,
} from '../../data/drafts.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { navigate, type ScreenProps } from '../../lib/router.js'
import { humanize } from '../../lib/words.js'
import { ErrorState } from '../../ui/page.js'
import { FormOfDraft } from './Form.js'
import { FormSkeleton } from './Skeleton.js'
import { heldSession } from './session.js'
import { type Fill, useFill, useFollow } from './useFill.js'
import { useSubmitted } from './useSubmitted.js'

export interface OpenDraft {
  readonly fill: Fill
  readonly number: string | undefined
  readonly view: InstanceView | undefined
}

/** Load a draft and give its session to the page: the form and the review open the same way. */
export function WithDraft(props: {
  readonly id: string
  readonly children: (draft: OpenDraft) => ReactNode
}): ReactNode {
  const { id } = props
  const drafts = useDrafts()
  const waiting = useWaiting()
  const forms = useForms()
  const row = draftNamed(drafts.data, id)
  const begun = waiting.data?.begun.find((draft) => draft.id === id)
  const held = heldSession(id)
  const view = useDraftView(id)
  const local = useHeldSlug(
    id,
    forms.data?.map((entry) => entry.slug)
  ).data
  const slug = row?.flowSlug ?? begun?.slug ?? held?.slug ?? local ?? undefined
  const form = useOpenForm(slug, row?.version)
  const state = view.data?.status.state
  // What was submitted meanwhile, or never was a draft, is a request now.
  const over = state !== undefined && state !== 'draft'
  useEffect(() => {
    if (over) navigate(to.request(id), { replace: true })
  }, [over, id])
  if (over) return null

  const title =
    row?.flowTitle ??
    forms.data?.find((entry) => entry.slug === slug)?.title ??
    (slug === undefined ? undefined : humanize(slug))
  const known =
    view.data !== undefined ||
    begun !== undefined ||
    held !== undefined ||
    typeof local === 'string'
  const waits = waiting.data === undefined || (drafts.data === undefined && !drafts.problem)
  const problem: Problem | undefined = known
    ? slug === undefined && !waits
      ? (drafts.problem ?? undefined)
      : form.problem
    : waits
      ? undefined
      : view.problem
  if (known && form.data !== undefined) {
    return (
      <Opened
        key={id}
        id={view.data?.instanceId ?? id}
        form={form.data}
        title={title ?? ''}
        number={view.data?.number ?? row?.number}
        view={view.data}
        savedAt={row?.updatedAt}
      >
        {props.children}
      </Opened>
    )
  }
  if (problem !== undefined) {
    return (
      <ErrorState
        problem={problem}
        what="This draft"
        page
        onRetry={() => {
          void drafts.reload()
          void view.reload()
          void form.reload()
        }}
      />
    )
  }
  return <FormSkeleton {...(title === undefined ? {} : { title })} />
}

function Opened(props: {
  readonly id: string
  readonly form: OpenForm
  readonly title: string
  readonly number: string | undefined
  readonly view: InstanceView | undefined
  readonly savedAt: number | undefined
  readonly children: (draft: OpenDraft) => ReactNode
}): ReactNode {
  const { id, view } = props
  const [form] = useState(props.form)
  const step = view?.tracker.find((entry) => entry.key === view.status.currentStep)
  const fill = useFill({
    instanceId: id,
    form,
    title: props.title,
    returned: step?.comment !== undefined || step?.state === 'sent-back',
  })
  const { session, now } = fill
  const [ready, setReady] = useState(now.started)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the first read opens the draft, later ones reconcile
  useEffect(() => {
    if (session.snapshot().started) {
      setReady(true)
      if (view !== undefined) session.reconcile(view)
      return
    }
    void session.resume(view, props.savedAt).then(() => setReady(true))
  }, [session, view])
  useFollow(session, ready)
  if (!ready) return <FormSkeleton title={props.title} />
  return props.children({ fill, number: props.number, view })
}

export default function DraftPage({ params }: ScreenProps): ReactNode {
  return <WithDraft id={params.id ?? ''}>{(draft) => <TheForm draft={draft} />}</WithDraft>
}

function TheForm({ draft }: { readonly draft: OpenDraft }): ReactNode {
  const submitted = useSubmitted(draft.fill, draft.fill.session.instanceId)
  return (
    <FormOfDraft
      fill={draft.fill}
      number={draft.number}
      view={draft.view}
      onSubmitted={submitted}
    />
  )
}
