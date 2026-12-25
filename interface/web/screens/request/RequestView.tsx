// One request (SCREENS.md 3.2): what is asked, who asks, where it stands,
// whose turn it is and what the reader can do, with its approvals, comments,
// activity and files beside it. The page of a request and the reading pane of
// the Inbox show the same view; it asks its own width what fits.

import { Avatar } from '@astryxdesign/core/Avatar'
import { AvatarGroup } from '@astryxdesign/core/AvatarGroup'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Link } from '@astryxdesign/core/Link'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { givenName, groupOf } from '../../../app/format.js'
import {
  type InstanceView,
  instancePdfUrl,
  readInstance,
  type TimelineEntry,
} from '../../../client/client.js'
import { leaveInbox, returnToInbox, useQueue } from '../../data/inbox.js'
import {
  type Answer,
  answersOf,
  type RequestReads,
  useEvents,
  useRequest,
} from '../../data/request.js'
import type { RequestRow } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { awayWords, forWhom } from '../../lib/away.js'
import type { Problem } from '../../lib/errors.js'
import { type Act, changedRequest, INTENT } from '../../lib/intents.js'
import { useLive } from '../../lib/live.js'
import { tellNews, useNews } from '../../lib/news.js'
import { approvedWords, partNames, partsOf, partsSentence } from '../../lib/parts.js'
import { usePref } from '../../lib/prefs.js'
import { navigate, useSearch } from '../../lib/router.js'
import { usePeople, useSession } from '../../lib/session.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { closeToastsAbout } from '../../lib/toast.js'
import { readTrail } from '../../lib/trail.js'
import { amount, count, dueInSentence, humanize, statusOfView } from '../../lib/words.js'
import { DetailLayout, useWidth } from '../../ui/detail.js'
import { FilesOf } from '../../ui/form/files.js'
import { PanelIcon, PrintIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, facts, PageHeader, TextSkeleton } from '../../ui/page.js'
import { Due, Person, StatusBadge, useNow, When } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { Activity } from './Activity.js'
import { actsOf, isTurnOf, turnOf, turnWords } from './acts.js'
import { Banners } from './Banners.js'
import { Comments } from './Comments.js'
import { Decide } from './Decide.js'
import { DecidedLine, NewsLine, NextBar, OvertakenLine } from './DecidedBar.js'
import {
  type Decided,
  detailOf,
  overtakenWords,
  readTurn,
  shortOf,
  titleOf,
  undoneTitle,
} from './decided.js'
import { FormAnswers } from './FormAnswers.js'
import { earlierOf, revisionsOf } from './history.js'
import { stepName } from './names.js'
import { Files, Overview } from './Overview.js'
import { type Asking, RequestActions } from './RequestActions.js'
import { plainRefusal } from './refusal.js'
import css from './request.module.css'
import { useDecision } from './useDecision.js'
import { useSettledAct } from './useSettledAct.js'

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
          {done === undefined ? null : (
            <DecidedLine done={done} undoable={false} onUndone={() => setDone(undefined)} />
          )}
          <EmptyState
            title={`You no longer have access to ${known.current}`}
            description={done === undefined ? 'Its access changed.' : 'Your decision was saved.'}
            {...(done === undefined
              ? { action: <Button label="Go to Inbox" href={to.inbox()} /> }
              : {})}
          />
          {done === undefined ? null : <NextBar after={done.instanceId} />}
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
  const { me, can } = useSession()
  const { nameOf } = usePeople()
  const now = useNow()
  const phone = usePhone()
  const [box, width = 1200] = useWidth()
  const narrow = phone || width < TWO_COLUMNS
  const [search, change] = useSearch()
  const [local, setLocal] = useState<PanelKey | undefined>(undefined)
  const [about, setAbout] = useState<About | undefined>(undefined)
  const [open, setOpen] = usePref('request.panel', true)
  const [asking, setAsking] = useState<Asking | undefined>(undefined)
  const who = (person: string): string => nameOf(person, view.names)
  const posted = useSettledAct(
    view,
    reads,
    who,
    (choice) => void decided(choice.outcome, choice.part)
  )
  const plain = (problem: Problem): Problem => plainRefusal(problem, who)
  // The control that the reader pressed may be gone after the act; the focus then goes on.
  const acted = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is what an act leaves behind
  useEffect(() => {
    if (!acted.current) return
    acted.current = false
    requestAnimationFrame(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return
      const bar = document.querySelector<HTMLElement>('[data-decision] [data-outcome]')
      const title = document.querySelector<HTMLElement>('[data-page-title]')
      ;(bar ?? title)?.focus({ preventScroll: true })
    })
  }, [view.version])
  const intent: Act = {
    ...posted,
    problem: posted.problem === undefined ? undefined : plain(posted.problem),
    act: async (...intents) => {
      acted.current = true
      const refused = await posted.act(...intents)
      if (refused === undefined && intents.some(({ type }) => type === INTENT.undone)) {
        returnToInbox(view.instanceId)
      }
      return refused === undefined ? undefined : plain(refused)
    },
  }
  const decision = useDecision(view, row, intent.act)
  // A step that was the reader's turn, and that somebody else ended while it stood open here.
  const turn = useRef<{ readonly step: string; readonly parts: readonly string[] } | undefined>(
    undefined
  )
  if (decision.acts && view.status.currentStep !== undefined) {
    turn.current = {
      step: view.status.currentStep,
      parts: decision.parts.map(({ key }) => key),
    }
  }
  const overtaken =
    decision.acts || turn.current === undefined || done !== undefined || posted.acting
      ? undefined
      : overtakenWords({
          view,
          timeline: reads.timeline.data,
          step: turn.current.step,
          parts: turn.current.parts,
          me: me.id,
          nameOf: who,
          tried: posted.tooLate === turn.current.step,
        })
  // What a line said about the request before this change is not true any more.
  const version = useRef(view.version)
  useEffect(() => {
    if (version.current === view.version) return
    version.current = view.version
    closeToastsAbout(view.instanceId)
  }, [view.version, view.instanceId])
  const { number, subject } = view
  const news = useNews(view.instanceId, view.version)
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
  const [opened, setOpened] = useState(0)
  const show = (next: PanelKey): void => {
    if (page) change({ panel: next === (narrow ? 'request' : 'overview') ? null : next })
    else setLocal(next)
    if (!narrow) setOpen(true)
  }
  const trail = useMemo(() => readTrail(number), [number])
  const back = trail?.href ?? to.requests()
  const list = trail?.href?.startsWith(to.inbox()) === true ? 'Inbox' : 'Requests'
  const again =
    row !== undefined &&
    row.starter.id === me.id &&
    view.status.state !== 'draft' &&
    can('instance.start', row.flowSlug)
      ? to.copyRequest(row.flowSlug, number)
      : undefined
  const others = present.filter((person) => person.id !== me.id)

  /** The decision stands: read the request again and say where it went. */
  async function decided(outcome: string, part?: string): Promise<void> {
    const decidedPart = partsOf(view).find(({ key }) => key === part)
    const [after, next] = await Promise.all([
      readInstance(view.instanceId).catch(() => undefined),
      readTurn(view.instanceId),
    ])
    const undoable = after?.undoable
    // A person in two parts of the step still has the other one to decide (WF-6).
    const rest = partsOf(after)
    const mine = undoable?.actor === me.id ? undoable : undefined
    const result: Decided = {
      instanceId: view.instanceId,
      number,
      subject,
      outcome,
      title: titleOf(view, outcome, who, decidedPart),
      past: shortOf(view, outcome),
      detail:
        after === undefined
          ? undefined
          : [
              detailOf(after, (one) => nameOf(one, after.names), next, now),
              rest.length === 0 ? '' : `Your decision for ${partNames(rest)} is still needed.`,
            ].join(' '),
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
    if (rest.length > 0) setDone(result)
    else if (props.onDecided !== undefined) props.onDecided(result)
    else {
      if (row !== undefined) leaveInbox({ ...row, id: view.instanceId })
      setDone(result)
    }
  }

  /** The undo stands, from the button or from the history: say so where the decision stood (S16). */
  async function undone(entry?: TimelineEntry): Promise<void> {
    setDone(undefined)
    const after = await readInstance(view.instanceId).catch(() => undefined)
    if (after === undefined) return
    const back = isTurnOf(after, turnOf(after, undefined).ids, me.id)
    tellNews({
      about: view.instanceId,
      version: after.version,
      title: undoneTitle(entry, me.id),
      detail: back
        ? 'This is waiting on you again.'
        : detailOf(after, (one) => nameOf(one, after.names), undefined, now),
    })
  }

  // Without the form the answers stand in another order and under no step, and
  // they would move while the reader aims at one.
  const settled = useRef(false)
  if (!reads.formLoading) settled.current = true
  const body = !settled.current ? (
    <div className={css.loading} aria-busy="true">
      <TextSkeleton lines={9} />
    </div>
  ) : (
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
        key={opened}
        id={id}
        view={view}
        reads={reads}
        act={intent.act}
        onUndone={(entry) => void undone(entry)}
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
  const state = statusOfView(view)
  // In the inbox the line below says "Assigned to you", so "Waiting" adds nothing.
  const said = !page && state.key === 'waiting' && isTurnOf(view, turnOf(view, row).ids, me.id)
  const undoable =
    view.undoable !== undefined && view.undoable.actor === me.id && view.undoable.until > now

  return (
    <div ref={box} className={css.view} data-request={number} data-narrow={narrow ? '' : undefined}>
      <DetailLayout
        header={
          <>
            {done !== undefined ? (
              <DecidedLine done={done} undoable={undoable} onUndone={() => void undone()} />
            ) : overtaken !== undefined ? (
              <OvertakenLine {...overtaken} />
            ) : news !== undefined ? (
              <NewsLine {...news} />
            ) : page ? (
              <Turn view={view} row={row} />
            ) : null}
            <PageHeader
              title={subject}
              documentTitle={`${number} ${subject}`}
              level={page ? 1 : 2}
              {...(page
                ? { parent: { label: list, href: back }, here: number }
                : {
                    start: (
                      <Link href={to.request(number)} className="tnum">
                        {number}
                      </Link>
                    ),
                  })}
              badge={said ? null : <StatusBadge status={state} />}
              controls={
                <>
                  {others.length === 0 ? null : (
                    <span
                      title={`${others.map((person) => person.displayName).join(', ')} viewing`}
                      data-presence=""
                    >
                      <AvatarGroup size="sm">
                        {others.slice(0, 4).map((person) => (
                          <Avatar
                            key={person.id}
                            name={givenName(person.displayName)}
                            alt={person.displayName}
                            tooltip={person.displayName}
                          />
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
                  <RequestActions
                    view={view}
                    number={number}
                    act={intent.act}
                    again={again}
                    form={row}
                    asking={asking}
                    onAsk={setAsking}
                  />
                </>
              }
              description={
                <Facts
                  view={view}
                  row={row}
                  phone={phone}
                  said={page && done === undefined && overtaken === undefined && news === undefined}
                  worth={worthOf(answers)}
                />
              }
              {...(narrow ? { tabs } : {})}
            />
          </>
        }
        banners={
          <Banners
            view={view}
            act={intent}
            revisions={revisions}
            labelOf={labelOf}
            onShow={(next) => {
              // It opens on the changes, also when somebody looked at the timeline there.
              setOpened((count) => count + 1)
              show(next)
            }}
            again={again}
            acts={acts}
            back={reads.timeline.data?.findLast(
              (entry) => entry.type === 'step.sent-back@1' && entry.undone !== true
            )}
            form={row}
            onAssign={() => setAsking('reassign')}
          />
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
            {page && !decision.acts && (done !== undefined || overtaken !== undefined) ? (
              <NextBar after={view.instanceId} />
            ) : null}
            {/* On a phone a comment has a box of its own at the end of the screen. */}
            {phone && panel === 'comments' ? null : (
              <Decide
                view={view}
                decision={decision}
                number={number}
                acting={intent.acting}
                waits={reads.rowLoading}
                problem={intent.problem}
                row={row}
                acts={acts}
                overtaken={overtaken?.who}
                labelOf={labelOf}
                onShowForm={() => narrow && show('request')}
                onDone={(outcome) => void decided(outcome, decision.part?.key)}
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
  const { nameOf } = usePeople()
  const now = useNow()
  const key = view.status.currentStep
  if (key === undefined || view.status.state === 'draft') return null
  const turn = turnOf(view, row)
  if (!isTurnOf(view, turn.ids, me.id)) return null
  const step = view.tracker.find((entry) => entry.key === key)
  const group = groupOf(step)
  const others = turn.ids.length - 1 + turn.more
  // The time that counts for the reader is that of their own parts (WF-6).
  const mine = partsOf(view)
  const dueAt =
    mine.length === 0
      ? step?.dueAt
      : mine.map((part) => part.dueAt ?? Number.POSITIVE_INFINITY).sort((a, b) => a - b)[0]
  const due = dueAt === undefined || dueAt === Number.POSITIVE_INFINITY ? undefined : dueAt
  const late = due !== undefined && due < now
  const what = `${stepName(view, key)}${mine.length === 0 ? '' : `, ${partNames(mine)}`}`
  // In two parts it can be for two people, and the choice of the part says for whom (WF-6, AS-8).
  const places = new Set(mine.map(({ standsFor }) => standsFor))
  const person = mine.length === 0 ? view.standsFor : places.size === 1 ? [...places][0] : undefined
  // A group decides together; otherwise one of several does.
  const who =
    group !== undefined || others === 0
      ? 'Waiting on you'
      : `Waiting on you or ${count(others, 'other person', 'other people')}`
  return (
    <p className={css.turn} data-turn="you" data-late={late ? '' : undefined}>
      <span>
        <strong>{`${who}${forWhom(person === undefined ? undefined : nameOf(person, view.names))}: ${what}`}</strong>
        {group === undefined ? null : `, ${approvedWords(step)}`}
        {due === undefined ? null : `, ${dueInSentence(due, now)}`}
      </span>
    </p>
  )
}

/** One line under the title: the form, who asks, whose turn it is and until when. */
function Facts(props: {
  readonly view: InstanceView
  readonly row: RequestRow | undefined
  readonly phone: boolean
  /** The line at the top of the page says whose turn it is. */
  readonly said: boolean
  /** What the request is worth, in words. */
  readonly worth: string | undefined
}): ReactNode {
  const { view, row, phone, worth } = props
  const { nameOf } = usePeople()
  const now = useNow()
  const step = view.status.currentStep
  const formTitle = row === undefined ? '' : (row.flowTitle ?? humanize(row.flowSlug))
  const open = step !== undefined && view.status.state !== 'draft'
  const tracker = view.tracker.find((entry) => entry.key === step)
  const { me } = useSession()
  const turn = turnOf(view, row)
  const mine = isTurnOf(view, turn.ids, me.id)
  // Whom it waits for alone, and who has it while they are away (AS-8).
  const [only] = turn.ids
  const away = turn.ids.length === 1 && only !== undefined ? view.away?.[only] : undefined
  const said = mine && props.said
  return (
    <p className={facts} data-status-line="">
      {row === undefined ? (
        <Skeleton width={320} height={14} />
      ) : (
        <>
          {worth === undefined ? null : (
            <span className={`tnum ${css.worth}`} data-worth="">
              {worth}
            </span>
          )}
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
          {tracker?.parts === undefined
            ? `Assigned to ${turnWords(turn.ids, me.id, (who) => nameOf(who, turn.names), turn.more)}${view.standsFor === undefined && away !== undefined ? `, ${awayWords(away, now)}` : ''}`
            : partsSentence(tracker.parts)}
        </span>
      )}
      {open && !said && tracker?.dueAt !== undefined ? (
        <span>
          <Due at={tracker.dueAt} inline />
        </span>
      ) : null}
    </p>
  )
}

/** The amount that a decision is about: the largest one, because a total is never less than its parts. */
function worthOf(answers: readonly Answer[]): string | undefined {
  let worth: { readonly value: number; readonly currency: string | undefined } | undefined
  for (const { control, value, currency } of answers) {
    if (control !== 'money' || typeof value !== 'number' || value <= (worth?.value ?? 0)) continue
    worth = { value, currency }
  }
  return worth === undefined ? undefined : amount(worth.value, worth.currency)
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
