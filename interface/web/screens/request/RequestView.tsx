// One request (SCREENS.md 3.2): what is asked, who asks, where it stands,
// whose turn it is and what the reader can do, with its approvals, comments,
// activity and files beside it. The page of a request and the reading pane of
// the Inbox show the same view; it asks its own width what fits.

import { Avatar } from '@astryxdesign/core/Avatar'
import { AvatarGroup } from '@astryxdesign/core/AvatarGroup'
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs'
import { Button } from '@astryxdesign/core/Button'
import { Heading } from '@astryxdesign/core/Heading'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { useToast } from '@astryxdesign/core/Toast'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { groupOf } from '../../../app/format.js'
import { type InstanceView, instancePdfUrl, readInstance } from '../../../client/client.js'
import { useQueue } from '../../data/inbox.js'
import { answersOf, type RequestReads, useEvents, useRequest } from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import type { Problem } from '../../lib/errors.js'
import { type Act, changedRequest, INTENT, useIntent } from '../../lib/intents.js'
import { useLive } from '../../lib/live.js'
import { usePref } from '../../lib/prefs.js'
import { navigate, useSearch } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { readTrail } from '../../lib/trail.js'
import { count, dueWords, humanize, inSentence, statusOfView } from '../../lib/words.js'
import { DetailLayout, useWidth } from '../../ui/detail.js'
import { FilesOf } from '../../ui/form/files.js'
import { PanelIcon, PrintIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, TextSkeleton, usePageTitle } from '../../ui/page.js'
import { Person, StatusBadge, useNow, When } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { Activity } from './Activity.js'
import { actsOf, turnOf, turnWords } from './acts.js'
import { Banners } from './Banners.js'
import { Comments } from './Comments.js'
import { Decide } from './Decide.js'
import { DecidedBar } from './DecidedBar.js'
import { DueWords } from './DueWords.js'
import { type Decided, detailOf, titleOf } from './decided.js'
import { FormAnswers } from './FormAnswers.js'
import { earlierOf, revisionsOf } from './history.js'
import { stepName } from './names.js'
import { Files, Overview } from './Overview.js'
import { RequestActions } from './RequestActions.js'
import { plainRefusal } from './refusal.js'
import css from './request.module.css'
import { useDecision } from './useDecision.js'

export type { Decided } from './decided.js'

/** Under this width the parts of a request are tabs of one column. */
const TWO_COLUMNS = 1000

export interface RequestViewProps {
  /** The id or the number of the request. */
  readonly id: string
  /** `page` names the document and holds its tab in the address; `pane` touches neither. */
  readonly place?: 'page' | 'pane'
  /**
   * Called when a decision of the reader stands. A pane goes to its next request
   * here and says what happened; without it the view says so itself.
   */
  readonly onDecided?: ((done: Decided) => void) | undefined
}

export function RequestView(props: RequestViewProps): ReactNode {
  const { id } = props
  const reads = useRequest(id)
  const { view } = reads
  const [done, setDone] = useState<Decided | undefined>(undefined)
  // What the reader may no longer read is gone, and the page says what it knows (I8).
  const known = useRef<string | undefined>(undefined)
  if (view.data !== undefined) known.current = view.data.number
  if (view.data === undefined) {
    if (view.problem === undefined) return <Loading />
    if (known.current !== undefined && view.problem.kind === 'no-access') {
      return (
        <div className={css.gone}>
          <EmptyState
            title={`You no longer have access to ${known.current}`}
            description={done === undefined ? 'Its access changed.' : 'Your decision was saved.'}
            {...(done === undefined
              ? { action: <Button label="Go to Inbox" href={to.inbox()} /> }
              : {})}
          />
          {done === undefined ? null : (
            <DecidedBar done={done} undoable={false} onUndone={() => setDone(undefined)} />
          )}
        </div>
      )
    }
    return (
      <ErrorState
        problem={view.problem}
        what="This request"
        page={props.place !== 'pane'}
        onRetry={() => void view.reload()}
      />
    )
  }
  return (
    <FilesOf instanceId={view.data.instanceId}>
      <Loaded {...props} view={view.data} reads={reads} done={done} setDone={setDone} />
    </FilesOf>
  )
}

export type PanelKey = 'request' | 'overview' | 'comments' | 'activity' | 'files'

/** What the comments and the history are about, when an answer opens them. */
export interface About {
  readonly field: string
}

function Loaded(
  props: RequestViewProps & {
    readonly view: InstanceView
    readonly reads: RequestReads
    readonly done: Decided | undefined
    readonly setDone: (done: Decided | undefined) => void
  }
): ReactNode {
  const { id, place = 'page', view, reads, done, setDone } = props
  const { row, form } = reads
  const page = place === 'page'
  const { me } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const toast = useToast()
  const phone = usePhone()
  const [box, width = 1200] = useWidth()
  const narrow = phone || width < TWO_COLUMNS
  const [search, change] = useSearch()
  const [local, setLocal] = useState<PanelKey | undefined>(undefined)
  const [about, setAbout] = useState<About | undefined>(undefined)
  const [open, setOpen] = usePref('request.panel', true)
  const posted = useIntent(view.instanceId)
  const plain = (problem: Problem): Problem =>
    plainRefusal(problem, (who) => nameOf(who, view.names))
  // The control that the reader pressed may be gone after the act; the focus then goes on.
  const acted = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is what an act leaves behind
  useEffect(() => {
    if (!acted.current) return
    acted.current = false
    requestAnimationFrame(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return
      const bar = document.querySelector<HTMLElement>('[data-decision] [data-outcome]')
      const title = document.querySelector<HTMLElement>('[data-request-title]')
      ;(bar ?? title)?.focus({ preventScroll: true })
    })
  }, [view.version])
  const intent: Act = {
    ...posted,
    problem: posted.problem === undefined ? undefined : plain(posted.problem),
    act: async (...intents) => {
      acted.current = true
      const refused = await posted.act(...intents)
      return refused === undefined ? undefined : plain(refused)
    },
  }
  const decision = useDecision(view, row, intent.act)
  const { number, subject } = view
  usePageTitle(page ? `${number} ${subject}` : undefined)
  const { present, say } = useLive({ instance: view.instanceId }, () => changedRequest())
  const step = view.status.currentStep
  // biome-ignore lint/correctness/useExhaustiveDependencies: say belongs to the channel
  useEffect(() => say(step), [step])
  useShortcut({ keys: ']', label: 'Show or hide the panel' }, () => setOpen(!open), {
    when: !narrow,
  })
  useShortcut({ keys: 'p', label: 'Print' }, () => window.open(instancePdfUrl(view.instanceId)))

  const answers = useMemo(() => answersOf(view, form), [view, form])
  const files = answers.filter((answer) => answer.control === 'file' && (answer.value ?? '') !== '')
  const labelOf = (field: string): string =>
    form?.fields.find((entry) => entry.key === field)?.label ??
    answers.find((answer) => answer.key === field)?.label ??
    humanize(field)
  const returned = reads.timeline.data?.some((entry) => entry.type === 'step.sent-back@1') === true
  const events = useEvents(view.instanceId, returned)
  const revisions = useMemo(() => revisionsOf(events.data ?? []), [events.data])
  const earlier = useMemo(() => earlierOf(revisions), [revisions])

  const acts = useMemo(() => actsOf(reads.timeline.data), [reads.timeline.data])
  const talk = reads.comments.data
  const wanted = page ? (search.get('panel') as PanelKey | null) : (local ?? null)
  const panel: PanelKey = narrow
    ? (wanted ?? 'request')
    : wanted === null || wanted === 'request'
      ? 'overview'
      : wanted
  const show = (next: PanelKey): void => {
    if (page) change({ panel: next === (narrow ? 'request' : 'overview') ? null : next })
    else setLocal(next)
    if (!narrow) setOpen(true)
  }
  const trail = useMemo(() => readTrail(number), [number])
  const back = trail?.href ?? to.requests()
  const list = trail?.href?.startsWith(to.inbox()) === true ? 'Inbox' : 'Requests'
  const others = present.filter((person) => person.id !== me.id)

  /** The decision stands: read the request again and say where it went. */
  const decided = async (outcome: string, target?: string): Promise<void> => {
    const after = await readInstance(view.instanceId).catch(() => undefined)
    const undoable = after?.undoable
    const mine = undoable?.actor === me.id ? undoable : undefined
    const result: Decided = {
      instanceId: view.instanceId,
      number,
      subject,
      outcome,
      title: titleOf(view, outcome, target),
      detail: after === undefined ? undefined : detailOf(after, (who) => nameOf(who, after.names)),
      undo:
        after === undefined || mine === undefined
          ? undefined
          : () =>
              intent.act({
                type: INTENT.undone,
                payload: {
                  eventId: mine.seq,
                  reason: 'Undone by the person who decided',
                  version: after.version,
                },
              }),
    }
    if (props.onDecided !== undefined) props.onDecided(result)
    else setDone(result)
  }

  const body = (
    <FormAnswers
      view={view}
      answers={answers}
      acts={acts}
      narrow={narrow}
      decision={decision}
      act={intent}
      earlier={earlier}
      comments={talk?.comments ?? []}
      onAbout={(field) => {
        setAbout({ field })
        show('comments')
      }}
    />
  )
  const parts: Readonly<Record<PanelKey, () => ReactNode>> = {
    request: () => body,
    overview: () => <Overview view={view} reads={reads} number={number} />,
    comments: () => (
      <Comments
        instanceId={view.instanceId}
        comments={reads.comments}
        labelOf={labelOf}
        about={about?.field}
        onAbout={(field) => setAbout(field === undefined ? undefined : { field })}
      />
    ),
    activity: () => (
      <Activity
        id={id}
        view={view}
        reads={reads}
        act={intent.act}
        revisions={revisions}
        labelOf={labelOf}
      />
    ),
    files: () => <Files files={files} view={view} acts={acts} />,
  }
  const tabs = (
    <TabList
      value={panel}
      onChange={(next) => show(next as PanelKey)}
      aria-label="Parts of the request"
      size="sm"
      hasDivider={!narrow}
    >
      {narrow ? <Tab value="request" label="Request" /> : null}
      <Tab value="overview" label={phone ? 'Steps' : narrow ? 'Approvals' : 'Overview'} />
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
  const undoable =
    view.undoable !== undefined && view.undoable.actor === me.id && view.undoable.until > now

  return (
    <div ref={box} className={css.view} data-request={number} data-narrow={narrow ? '' : undefined}>
      <DetailLayout
        header={
          <header className={css.header} data-tabs={narrow ? '' : undefined}>
            {page ? <Turn view={view} row={row} /> : null}
            <div className={css.headLine}>
              {page && phone ? (
                <span className={css.back}>
                  <IconButton
                    label={`Back to ${list}`}
                    variant="ghost"
                    icon={<Icon icon="chevronLeft" size="sm" />}
                    href={back}
                  />
                  <span className="tnum">{number}</span>
                </span>
              ) : page ? (
                <Breadcrumbs variant="supporting">
                  <BreadcrumbItem href={back}>{list}</BreadcrumbItem>
                  <BreadcrumbItem isCurrent>{number}</BreadcrumbItem>
                </Breadcrumbs>
              ) : (
                <Link href={to.request(number)} className="tnum">
                  {number}
                </Link>
              )}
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
                {page ? <Neighbours id={view.instanceId} number={number} phone={phone} /> : null}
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
                {narrow ? null : (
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
              <Heading level={page ? 1 : 2}>
                <span title={subject} tabIndex={-1} data-request-title="">
                  {subject}
                </span>
              </Heading>
              <StatusBadge status={statusOfView(view)} />
            </div>
            <Facts view={view} row={row} phone={phone} page={page} />
            {narrow ? <div className={css.headTabs}>{tabs}</div> : null}
          </header>
        }
        banners={
          <Banners view={view} act={intent} revisions={revisions} labelOf={labelOf} onShow={show} />
        }
        side={
          narrow ? undefined : (
            <div className={css.side}>
              {tabs}
              <div className={css.sideBody}>
                <h2 className="sr-only">{PANEL_TITLE[panel]}</h2>
                {parts[panel]()}
              </div>
            </div>
          )
        }
        sideLabel="About the request"
        sideOpen={open}
        bar={
          <>
            {done === undefined ? null : (
              <DecidedBar
                done={done}
                undoable={undoable}
                onUndone={() => {
                  setDone(undefined)
                  toast({ body: `${number}: your decision was undone` })
                }}
              />
            )}
            {/* A comment has a box of its own at the end of the screen. */}
            {narrow && panel === 'comments' ? null : (
              <Decide
                view={view}
                decision={decision}
                number={number}
                acting={intent.acting}
                problem={intent.problem}
                row={row}
                acts={acts}
                onShowForm={() => narrow && show('request')}
                onDone={(outcome, target) => void decided(outcome, target)}
              />
            )}
          </>
        }
      >
        {narrow && panel !== 'request' ? <h2 className="sr-only">{PANEL_TITLE[panel]}</h2> : null}
        {narrow ? parts[panel]() : body}
        <div className={css.onPaper}>{parts.overview()}</div>
      </DetailLayout>
    </div>
  )
}

const PANEL_TITLE: Readonly<Record<PanelKey, string>> = {
  request: 'Request',
  overview: 'Overview',
  comments: 'Comments',
  activity: 'Activity',
  files: 'Files',
}

/** Where the request stands in the list it was opened from, else in the reader's inbox. */
function Neighbours(props: {
  readonly id: string
  readonly number: string
  readonly phone: boolean
}): ReactNode {
  const inbox = useQueue()
  const trail = useMemo(() => readTrail(props.number), [props.number])
  const items = trail?.items ?? inbox?.map((item) => item.number) ?? []
  const at = items.indexOf(props.number)
  const before = at > 0 ? items[at - 1] : undefined
  const after = at === -1 ? undefined : items[at + 1]
  const go = (number: string | undefined): void => {
    if (number !== undefined) navigate(to.request(number))
  }
  useShortcut({ keys: 'j', label: 'Next request' }, () => go(after), { when: after !== undefined })
  useShortcut({ keys: 'k', label: 'Previous request' }, () => go(before), {
    when: before !== undefined,
  })
  if (at === -1 || items.length < 2) return null
  return (
    <span className={css.neighbours} data-position={`${at + 1}/${items.length}`}>
      {props.phone ? null : (
        <span className={css.quiet}>
          {`${at + 1} of ${items.length} in ${trail?.label ?? 'Assigned to me'}`}
        </span>
      )}
      <IconButton
        label="Previous request"
        tooltip="Previous request (K)"
        variant="ghost"
        size="sm"
        icon={<Icon icon="chevronLeft" size="sm" />}
        isDisabled={before === undefined}
        onClick={() => go(before)}
      />
      <IconButton
        label="Next request"
        tooltip="Next request (J)"
        variant="ghost"
        size="sm"
        icon={<Icon icon="chevronRight" size="sm" />}
        isDisabled={after === undefined}
        onClick={() => go(after)}
      />
    </span>
  )
}

/** The first line of the page for the person whose turn it is: "Waiting on you: Manager approval, due tomorrow". */
function Turn(props: {
  readonly view: InstanceView
  readonly row: RequestRow | undefined
}): ReactNode {
  const { view, row } = props
  const { me } = useSession()
  const now = useNow()
  const key = view.status.currentStep
  if (key === undefined || view.status.state === 'draft') return null
  const turn = turnOf(view, row)
  if (!turn.ids.includes(me.id)) return null
  const step = view.tracker.find((entry) => entry.key === key)
  const group = groupOf(step)
  const others = turn.ids.length - 1 + turn.more
  const late = step?.dueAt !== undefined && step.dueAt < now
  // A group decides together; otherwise one of several does.
  const who =
    group !== undefined || others === 0
      ? 'Waiting on you'
      : `Waiting on you or ${count(others, 'other person', 'other people')}`
  return (
    <p className={css.turn} data-turn="you" data-late={late ? '' : undefined}>
      <span>
        <strong>{`${who}: ${stepName(view, key)}`}</strong>
        {group === undefined ? null : `, ${group.approvals} of ${group.required} approved`}
        {step?.dueAt === undefined
          ? null
          : `, ${late ? '' : 'due '}${inSentence(dueWords(step.dueAt, now).text)}`}
      </span>
    </p>
  )
}

/** One line under the title: the form, who asks, whose turn it is and until when. */
function Facts(props: {
  readonly view: InstanceView
  readonly row: RequestRow | undefined
  readonly phone: boolean
  readonly page: boolean
}): ReactNode {
  const { view, row, phone } = props
  const { nameOf } = usePeople()
  const step = view.status.currentStep
  const formTitle = row === undefined ? '' : (row.flowTitle ?? humanize(row.flowSlug))
  const open = step !== undefined && view.status.state !== 'draft'
  const tracker = view.tracker.find((entry) => entry.key === step)
  const { me } = useSession()
  const turn = turnOf(view, row)
  const mine = turn.ids.includes(me.id)
  // The line at the top of a page says so already.
  const said = mine && props.page
  return (
    <p className={css.facts} data-status-line="">
      {row === undefined ? (
        <Skeleton width={320} height={14} />
      ) : (
        <>
          {/* A phone keeps the facts that decide; the rest stands under Approvals. */}
          {phone || formTitle === view.subject ? null : <span>{formTitle}</span>}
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
      {open && !phone ? (
        <span>{`Step ${view.status.step} of ${view.status.totalSteps}: ${stepName(view, step)}`}</span>
      ) : null}
      {!open || said || turn.ids.length === 0 ? null : (
        <span data-turn={mine ? 'you' : undefined} className={mine ? css.yourTurn : undefined}>
          {`Assigned to ${turnWords(turn.ids, me.id, (who) => nameOf(who, turn.names), turn.more)}`}
        </span>
      )}
      {open && !said && tracker?.dueAt !== undefined ? (
        <span>
          <DueWords at={tracker.dueAt} />
        </span>
      ) : null}
    </p>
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
