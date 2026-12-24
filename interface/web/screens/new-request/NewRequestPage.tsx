// `/requests/new/:form`: a form that nobody began yet. The first answer makes
// the draft, and the address becomes the draft's own while the page stays.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type InstanceView, readInstance } from '../../../client/client.js'
import { type OpenForm, useDrafts, useOpenForm } from '../../data/drafts.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useQuery } from '../../lib/query.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { instanceId as newInstanceId } from '../../lib/sources.js'
import { humanize, shortDate } from '../../lib/words.js'
import type { Values } from '../../ui/form/model.js'
import { EmptyState, ErrorState } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { FormOfDraft } from './Form.js'
import { FormSkeleton } from './Skeleton.js'
import { answersAgain, firstAnswers, useFill, useFollow } from './useFill.js'
import { useSubmitted } from './useSubmitted.js'

export default function NewRequestPage({ params }: ScreenProps): ReactNode {
  const slug = params.form ?? ''
  const forms = useForms()
  const form = useOpenForm(slug)
  const begun = useRef<OpenForm | undefined>(undefined)
  const [search] = useSearch()
  // The address loses it when the draft begins, and the page stays the same.
  const [from] = useState(() => search.get('from'))
  const earlier = useQuery(from === null ? null : ['request', from], () => readInstance(from ?? ''))
  const title = forms.data?.find((entry) => entry.slug === slug)?.title ?? humanize(slug)
  // From the first answer on the page keeps its form: one that is published meanwhile
  // moves the draft, not the page. Until then the newest version takes its place.
  const shown = begun.current?.slug === slug ? begun.current : form.data
  if (shown === undefined) {
    if (form.problem === undefined) return <FormSkeleton title={title} />
    if (form.problem.kind === 'not-found' || form.problem.kind === 'no-access') {
      return (
        <EmptyState
          title="This form does not exist, or you cannot start it"
          description="It may have a new address, or it may be closed."
          action={<Button label="Choose another form" href={to.newRequest()} />}
        />
      )
    }
    return (
      <ErrorState problem={form.problem} what="This form" page onRetry={() => void form.reload()} />
    )
  }
  // Somebody starts from an earlier request: its answers stand in the form when it opens.
  if (from !== null && earlier.data === undefined && earlier.problem === undefined) {
    return <FormSkeleton title={title} />
  }
  return (
    <Begin
      key={`${slug} ${shown.version}`}
      form={shown}
      title={title}
      earlier={from === null ? undefined : earlier.data}
      onBegun={() => {
        begun.current = shown
      }}
    />
  )
}

function Begin(props: {
  readonly form: OpenForm
  readonly title: string
  readonly earlier: InstanceView | undefined
  readonly onBegun: () => void
}): ReactNode {
  const [form] = useState(props.form)
  const [instanceId] = useState(newInstanceId)
  const fill = useFill({ instanceId, form, title: props.title, returned: false })
  const { session, now } = fill
  if (now.started) props.onBegun()
  const { earlier } = props
  useState(() =>
    session.prefill({
      ...firstAnswers(form),
      ...(earlier === undefined ? {} : answersAgain(form, earlier.values as Values)),
    })
  )
  useEffect(() => {
    // The router hears of it at the next move, so the focus stays in its field.
    if (now.started) window.history.replaceState(null, '', to.draft(instanceId))
  }, [now.started, instanceId])
  // The pages of the draft come to the device now, so a reload without a connection opens them.
  useEffect(() => {
    void import('./DraftPage.js')
    void import('./ReviewPage.js')
    void import('../drafts/DraftsPage.js')
  }, [])
  useFollow(session, now.started)
  const submitted = useSubmitted(fill, instanceId)
  return (
    <FormOfDraft
      fill={fill}
      number={undefined}
      view={undefined}
      onSubmitted={submitted}
      banners={
        earlier !== undefined ? (
          <Banner
            container="section"
            status="info"
            title={`The answers come from ${earlier.number}`}
            description="Check them, above all the dates. Files and signatures do not come with them."
            data-copied-from={earlier.number}
          />
        ) : now.started ? null : (
          <Earlier slug={form.slug} />
        )
      }
    />
  )
}

/** A draft of the same form that waits: offered, never opened by itself. */
function Earlier({ slug }: { readonly slug: string }): ReactNode {
  const time = useNow()
  const phone = usePhone()
  const drafts = useDrafts()
  const [closed, setClosed] = useState(false)
  const held = drafts.data?.items.filter((row) => row.flowSlug === slug && row.revisions === 0)
  const first = held?.[0]
  if (first === undefined || closed) return null
  const last = `Last changed ${shortDate(first.updatedAt ?? 0, time)}`
  const more = (held?.length ?? 0) - 1
  return (
    <Banner
      container="section"
      status="info"
      title={`You have a draft of this form: ${first.subject}`}
      description={
        <>
          {`${last}${more > 0 ? `, and ${more} more in Drafts` : ''}. `}
          {phone ? <Link href={to.draft(first.id)}>Open the draft</Link> : null}
        </>
      }
      isDismissable
      onDismiss={() => setClosed(true)}
      {...(phone
        ? {}
        : { endContent: <Button label="Open the draft" size="sm" href={to.draft(first.id)} /> })}
    />
  )
}
