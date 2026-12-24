// One request (SCREENS.md 3.2): what is asked, who asks, where it stands,
// whose turn it is and what the reader can do, with its approvals, comments,
// activity and files beside it.

import { Avatar } from '@astryxdesign/core/Avatar'
import { AvatarGroup } from '@astryxdesign/core/AvatarGroup'
import { Banner } from '@astryxdesign/core/Banner'
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { type InstanceView, instancePdfUrl, readInbox } from '../../../client/client.js'
import { type Answer, answersOf, type RequestReads, useRequest } from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { type Act, changedRequest, INTENT, useIntent } from '../../lib/intents.js'
import { useLive } from '../../lib/live.js'
import { usePref } from '../../lib/prefs.js'
import { navigate, type ScreenProps, useSearch } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { exactTime, humanize, outcomePast, statusOfView } from '../../lib/words.js'
import { Answers, AnswerValue } from '../../ui/answers.js'
import { DetailLayout } from '../../ui/detail.js'
import { Field, Fields } from '../../ui/fields.js'
import { FileIcon, PanelIcon, PrintIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, PageSection, TextSkeleton, usePageTitle } from '../../ui/page.js'
import { Due, Person, StatusBadge, useNow, When } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { Activity } from './Activity.js'
import { Approvals } from './Approvals.js'
import { Comments } from './Comments.js'
import { Decide } from './Decide.js'
import { RequestActions } from './RequestActions.js'
import css from './request.module.css'
import { type Decision, useDecision } from './useDecision.js'

/** The number, which a page that lost its access still names. */
const numberOf = (view: InstanceView | undefined, row: RequestRow | undefined): string =>
  view?.number ?? row?.number ?? 'Request'

export default function RequestPage({ params }: ScreenProps): ReactNode {
  const id = params.id ?? ''
  const reads = useRequest(id)
  const { view, row } = reads
  // What the reader may no longer read is gone, and the page says what it knows (I8).
  const known = useRef<{ readonly number: string } | undefined>(undefined)
  if (view.data !== undefined && row !== undefined)
    known.current = { number: numberOf(view.data, row) }
  if (view.data === undefined) {
    if (view.problem === undefined) return <Loading />
    if (known.current !== undefined && view.problem.kind === 'no-access') {
      return (
        <EmptyState
          title={`You no longer have access to ${known.current.number}`}
          description="Your decision was saved."
          action={<Button label="Go to Inbox" href={to.inbox()} />}
        />
      )
    }
    return (
      <ErrorState problem={view.problem} what="This request" onRetry={() => void view.reload()} />
    )
  }
  return <Loaded id={id} view={view.data} reads={reads} />
}

type PanelKey = 'request' | 'overview' | 'comments' | 'activity' | 'files'

function Loaded(props: {
  readonly id: string
  readonly view: InstanceView
  readonly reads: RequestReads
}): ReactNode {
  const { id, view, reads } = props
  const { row, form } = reads
  const { me } = useSession()
  const { nameOf } = usePeople()
  const phone = usePhone()
  const toast = useToast()
  const [search, change] = useSearch()
  const [open, setOpen] = usePref('request.panel', true)
  const intent = useIntent(view.instanceId)
  const decision = useDecision(view, row, intent.act)
  const number = numberOf(view, row)
  const { subject } = view
  usePageTitle(`${number} ${subject}`)
  const { present, say } = useLive({ instance: view.instanceId }, () => changedRequest())
  const step = view.status.currentStep
  // biome-ignore lint/correctness/useExhaustiveDependencies: say belongs to the channel
  useEffect(() => say(step), [step])
  useShortcut({ keys: ']', label: 'Show or hide the panel' }, () => setOpen(!open), {
    when: !phone,
  })
  useShortcut({ keys: 'p', label: 'Print' }, () => window.open(instancePdfUrl(view.instanceId)))

  const answers = useMemo(() => answersOf(view, form), [view, form])
  const files = answers.filter((answer) => answer.control === 'file' && (answer.value ?? '') !== '')
  const labelOf = (field: string): string =>
    answers.find((answer) => answer.key === field)?.label ?? humanize(field)
  const talk = reads.comments.data
  const wanted = search.get('panel') as PanelKey | null
  const panel: PanelKey = wanted ?? (phone ? 'request' : 'overview')
  const others = present.filter((person) => person.id !== me.id)

  const done = (outcome: string): void => {
    void readInbox('my')
      .catch(() => [])
      .then((next) => {
        const following = next.find((item) => item.instanceId !== view.instanceId)
        const close = toast({
          body: `${number}: ${outcomePast(outcome)}`,
          ...(following === undefined
            ? {}
            : {
                endContent: (
                  <Button
                    label="Next in inbox"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      close()
                      navigate(to.request(following.instanceId))
                    }}
                  />
                ),
              }),
        })
      })
  }

  const body = <Main view={view} answers={answers} decision={decision} act={intent} />
  const parts: Readonly<Record<PanelKey, () => ReactNode>> = {
    request: () => body,
    overview: () => <Overview view={view} reads={reads} subject={subject} number={number} />,
    comments: () => (
      <Comments instanceId={view.instanceId} comments={reads.comments} labelOf={labelOf} />
    ),
    activity: () => <Activity id={id} view={view} reads={reads} act={intent.act} />,
    files: () => <Files files={files} />,
  }
  const tabs = (
    <TabList
      value={panel}
      onChange={(next) => change({ panel: next === 'overview' && !phone ? null : next })}
      aria-label="Parts of the request"
      size="sm"
      hasDivider={!phone}
    >
      {phone ? <Tab value="request" label="Request" /> : null}
      <Tab value="overview" label={phone ? 'Approvals' : 'Overview'} />
      <Tab
        value="comments"
        label="Comments"
        endContent={
          talk === undefined || talk.comments.length === 0 ? null : (
            <span className={css.tabCount} data-new={talk.unseen > 0 ? '' : undefined}>
              {talk.comments.length}
            </span>
          )
        }
      />
      <Tab value="activity" label="Activity" />
      <Tab
        value="files"
        label="Files"
        endContent={
          files.length === 0 ? null : <span className={css.tabCount}>{files.length}</span>
        }
      />
    </TabList>
  )

  return (
    <DetailLayout
      header={
        <header className={css.header}>
          <div className={css.headLine}>
            <Breadcrumbs variant="supporting">
              <BreadcrumbItem href={to.requests()}>Requests</BreadcrumbItem>
              <BreadcrumbItem isCurrent>{number}</BreadcrumbItem>
            </Breadcrumbs>
            <span className={css.headEnd}>
              {others.length === 0 ? null : (
                <span
                  title={`${others.map((person) => person.displayName).join(', ')} viewing`}
                  data-presence=""
                >
                  <AvatarGroup size="sm">
                    {others.slice(0, 4).map((person) => (
                      <Avatar key={person.id} name={person.displayName} />
                    ))}
                  </AvatarGroup>
                </span>
              )}
              <IconButton
                label="Print or save as PDF"
                tooltip="Print or save as PDF"
                variant="ghost"
                size="sm"
                icon={<Icon icon={PrintIcon} size="sm" />}
                href={instancePdfUrl(view.instanceId)}
                target="_blank"
                rel="noopener"
                data-print-pdf=""
              />
              {phone ? null : (
                <IconButton
                  label={open ? 'Hide the panel' : 'Show the panel'}
                  tooltip={open ? 'Hide the panel' : 'Show the panel'}
                  variant="ghost"
                  size="sm"
                  icon={<Icon icon={PanelIcon} size="sm" />}
                  aria-pressed={open}
                  onClick={() => setOpen(!open)}
                />
              )}
              <RequestActions view={view} number={number} act={intent.act} />
            </span>
          </div>
          <div className={css.titleLine}>
            <Heading level={1}>{subject}</Heading>
            <StatusBadge status={statusOfView(view)} />
          </div>
          <Facts view={view} row={row} subject={subject} phone={phone} />
          {phone ? <div className={css.phoneTabs}>{tabs}</div> : null}
        </header>
      }
      banners={<Banners view={view} act={intent} />}
      side={
        phone ? undefined : (
          <div className={css.side}>
            {tabs}
            <div className={css.sideBody}>{parts[panel === 'request' ? 'overview' : panel]()}</div>
          </div>
        )
      }
      sideLabel="About the request"
      sideOpen={open}
      bar={
        <Decide
          view={view}
          decision={decision}
          number={number}
          acting={intent.acting}
          problem={intent.problem}
          onDone={done}
        />
      }
    >
      {phone ? parts[panel]() : body}
      {row === undefined ||
      step === undefined ||
      decision.acts ||
      view.status.state === 'draft' ? null : (
        <p className="sr-only">{`Waiting for ${nameOf(view.status.holder, view.names)}`}</p>
      )}
    </DetailLayout>
  )
}

/** One line under the title: the form, who asks, whose turn it is and until when. */
function Facts(props: {
  readonly view: InstanceView
  readonly row: RequestRow | undefined
  readonly subject: string
  readonly phone: boolean
}): ReactNode {
  const { view, row, phone } = props
  const step = view.status.currentStep
  const formTitle = row === undefined ? '' : (row.flowTitle ?? humanize(row.flowSlug))
  const open = step !== undefined && view.status.state !== 'draft'
  const tracker = view.tracker.find((entry) => entry.key === step)
  return (
    <p className={css.facts} data-status-line="">
      {row === undefined ? (
        <Skeleton width={320} height={14} />
      ) : (
        <>
          {/* A phone keeps the facts that decide; the rest stands under Approvals. */}
          {phone || formTitle === props.subject ? null : <span>{formTitle}</span>}
          <span>
            <Person id={row.starter.id} name={row.starter.displayName} />
          </span>
          {phone || row.submittedAt === undefined ? null : (
            <span>
              Submitted <When at={row.submittedAt} />
            </span>
          )}
        </>
      )}
      {open ? (
        <span>{`Step ${view.status.step} of ${view.status.totalSteps}: ${humanize(step)}`}</span>
      ) : null}
      {open && tracker?.dueAt !== undefined ? (
        <span>
          Due <Due inline at={tracker.dueAt} />
        </span>
      ) : null}
    </p>
  )
}

/** What the reader must know before the form: why it stands where it stands. */
function Banners(props: { readonly view: InstanceView; readonly act: Act }): ReactNode {
  const { view, act } = props
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const banners: ReactNode[] = []
  const { ended, status } = view
  const step = view.tracker.find((entry) => entry.key === status.currentStep)
  if (ended !== undefined) {
    const words = ended.result === 'rejected' ? 'Rejected' : humanize(ended.result)
    banners.push(
      <Banner
        key="ended"
        container="section"
        status={ended.result === 'rejected' ? 'error' : 'info'}
        title={`${words}${ended.by === undefined ? '' : ` by ${ended.by === me.id ? 'you' : nameOf(ended.by, view.names)}`} at ${humanize(ended.step)}, ${exactTime(ended.at)}`}
        {...(ended.comment === undefined ? {} : { description: ended.comment })}
      />
    )
  }
  if (view.withdrawal !== undefined) {
    const undoable = view.closedBy === me.id && view.undoUntil !== undefined && view.undoUntil > now
    banners.push(
      <Banner
        key="closed"
        container="section"
        status="info"
        title={`${view.withdrawal === 'cancelled' ? 'Cancelled' : 'Withdrawn'}${view.closedBy === undefined ? '' : ` by ${view.closedBy === me.id ? 'you' : nameOf(view.closedBy, view.names)}`}${view.closedAt === undefined ? '' : `, ${exactTime(view.closedAt)}`}`}
        {...((view.closeReason ?? '') === '' ? {} : { description: view.closeReason })}
        {...(undoable
          ? {
              endContent: (
                <Button
                  label="Undo"
                  size="sm"
                  data-undo=""
                  clickAction={async () => {
                    await act.act({ type: INTENT.reopened, payload: { version: view.version } })
                  }}
                />
              ),
            }
          : {})}
      />
    )
  }
  if (status.queue !== undefined) {
    banners.push(
      <Banner
        key="nobody"
        container="section"
        status="error"
        title={`No assignee for ${humanize(status.currentStep ?? 'this step')}`}
        description={
          view.canReassign ? 'Reassign the step to go on.' : 'The owner of the form was told.'
        }
      />
    )
  }
  if (step?.state === 'sent-back' && step.comment !== undefined) {
    banners.push(
      <Banner
        key="returned"
        container="section"
        status="warning"
        title="Returned for changes"
        description={step.comment}
      />
    )
  }
  return banners.slice(0, 2)
}

const answered = (value: Answer['value']): boolean =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0)

/** The form: the answers by the step that gave them, then what the reader must fill in. */
function Main(props: {
  readonly view: InstanceView
  readonly answers: readonly Answer[]
  readonly decision: Decision
  readonly act: Act
}): ReactNode {
  const { view, answers, decision, act } = props
  const { nameOf } = usePeople()
  const editable = new Set(decision.fields.map((field) => field.key))
  const errors = act.problem?.fields ?? {}
  const read = answers.filter((answer) => !editable.has(answer.key))
  const groups: { readonly step: string | undefined; readonly answers: Answer[] }[] = []
  for (const answer of read) {
    const group = groups.find((entry) => entry.step === answer.step)
    if (group === undefined) groups.push({ step: answer.step, answers: [answer] })
    else group.answers.push(answer)
  }
  const failing = Object.keys(errors)[0]
  useEffect(() => {
    if (failing === undefined) return
    const at = document.querySelector<HTMLElement>(`[data-field-row="${CSS.escape(failing)}"]`)
    const control = at?.querySelector<HTMLElement>('input, textarea, button, [tabindex]')
    control?.scrollIntoView({ block: 'center' })
    control?.focus({ preventScroll: true })
  }, [failing])
  if (view.status.state === 'draft') {
    return (
      <PageSection
        title="Draft"
        note="Only you can see it until you submit it."
        actions={
          <Button
            label="Continue in the classic page"
            size="sm"
            href={`/classic/?flow=draft&instance=${view.instanceId}`}
          />
        }
      >
        <Answers answers={answers} names={view.names} />
      </PageSection>
    )
  }
  return (
    <>
      {groups
        // A step that nobody reached, or that ended without answers, has nothing to read.
        .filter(
          (group) =>
            group.step === undefined ||
            group.step === view.tracker[0]?.key ||
            group.answers.some((answer) => answered(answer.value))
        )
        .map((group) => {
          const step = view.tracker.find((entry) => entry.key === group.step)
          return (
            <PageSection
              key={group.step ?? 'form'}
              title={group.step === undefined ? 'Form' : humanize(group.step)}
              note={
                step?.holder === undefined || step.state !== 'completed' ? undefined : (
                  <>
                    {nameOf(step.holder, view.names)}
                    {step.lastActivityAt === undefined
                      ? null
                      : `, ${exactTime(step.lastActivityAt)}`}
                  </>
                )
              }
            >
              <Answers answers={group.answers} names={view.names} />
            </PageSection>
          )
        })}
      {decision.fields.length === 0 ? null : (
        <PageSection
          title={`Your step: ${humanize(view.status.currentStep ?? '')}`}
          note="Goes with your decision."
          id="your-step"
        >
          <div className={css.form}>
            <Fields>
              {decision.fields.map((field) => (
                <Field
                  key={field.key}
                  field={field}
                  value={decision.values[field.key]}
                  onChange={(value) => decision.set(field.key, value)}
                  error={errors[field.key]}
                />
              ))}
            </Fields>
          </div>
        </PageSection>
      )}
    </>
  )
}

function Overview(props: {
  readonly view: InstanceView
  readonly reads: RequestReads
  readonly subject: string
  readonly number: string
}): ReactNode {
  const { view, reads } = props
  const { row } = reads
  return (
    <div className={css.overview}>
      <section aria-label="Approvals">
        <h3>Approvals</h3>
        <Approvals view={view} row={row} form={reads.form} timeline={reads.timeline.data} />
      </section>
      {row === undefined ? null : (
        <section aria-label="Details">
          <h3>Details</h3>
          <MetadataList columns="single" label={{ position: 'start', width: 112 }}>
            <MetadataListItem label="Number">
              <span className="tnum">{props.number}</span>
            </MetadataListItem>
            <MetadataListItem label="Requester">
              <Person id={row.starter.id} name={row.starter.displayName} />
            </MetadataListItem>
            <MetadataListItem label="Submitted">
              {row.submittedAt === undefined ? <When at={undefined} /> : exactTime(row.submittedAt)}
            </MetadataListItem>
            <MetadataListItem label="Form">
              {`${row.flowTitle ?? humanize(row.flowSlug)}, version ${row.version}`}
            </MetadataListItem>
            {row.revisions === 0 ? null : (
              <MetadataListItem label="Returned">{`${row.revisions} ${row.revisions === 1 ? 'time' : 'times'}`}</MetadataListItem>
            )}
            {row.doneAt === undefined ? null : (
              <MetadataListItem label="Closed">{exactTime(row.doneAt)}</MetadataListItem>
            )}
          </MetadataList>
        </section>
      )}
    </div>
  )
}

function Files({ files }: { readonly files: readonly Answer[] }): ReactNode {
  if (files.length === 0) return <EmptyState compact title="No files" />
  return (
    <ul className={css.files}>
      {files.map((file) => (
        <li key={file.key}>
          <Icon icon={FileIcon} size="sm" color="secondary" />
          <span className="truncate">
            <AnswerValue control="text" value={file.value} />
          </span>
          <span className={css.quiet}>{file.label}</span>
        </li>
      ))}
    </ul>
  )
}

function Loading(): ReactNode {
  return (
    <div className={css.loading} aria-busy="true">
      <Skeleton width={180} height={12} />
      <Skeleton width={360} height={22} index={1} />
      <Skeleton width={520} height={12} index={2} />
      <TextSkeleton lines={9} />
    </div>
  )
}
