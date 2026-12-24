// The inbox (SCREENS.md 3.3): what waits on the reader, with the whole request
// beside it. A decision goes on to the next request, and Undo stays in reach.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Kbd } from '@astryxdesign/core/Kbd'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  followingOf,
  groupInbox,
  INBOX_SORTS,
  INBOX_TABS,
  type InboxRow,
  type InboxRows,
  type InboxSort,
  type InboxTab,
  useInbox,
} from '../../data/inbox.js'
import { markRead, useNotifications } from '../../data/notifications.js'
import { to } from '../../lib/addresses.js'
import { usePref } from '../../lib/prefs.js'
import { type ScreenProps, useSearch } from '../../lib/router.js'
import { useShortcut } from '../../lib/shortcuts.js'
import { writeTrail } from '../../lib/trail.js'
import { count, humanize } from '../../lib/words.js'
import { ViewTabs } from '../../ui/filters.js'
import { EmptyState, ErrorState, Page, PageHeader, TextSkeleton, useSlow } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import type { Decided } from '../request/decided.js'
import { RequestView } from '../request/RequestView.js'
import { InboxList, InboxSkeleton } from './InboxList.js'
import css from './inbox.module.css'
import { useSteadyRows } from './useSteadyRows.js'

const UNREAD = { unread: true, kind: '' }
/** How long a request shows before its notifications count as read. */
const READ_AFTER_MS = 1_000

export default function InboxPage(_: ScreenProps): ReactNode {
  const [search, change] = useSearch()
  const phone = usePhone()
  const inbox = useInbox()
  const rows = inbox.data?.rows
  const tab = INBOX_TABS.find((entry) => entry.key === search.get('tab'))?.key ?? 'assigned'
  const slow = useSlow(rows === undefined && inbox.problem === undefined)
  const open = search.get('request')
  const header = (
    <PageHeader
      title="Inbox"
      tabs={
        <ViewTabs
          label="Parts of the inbox"
          views={INBOX_TABS.map((entry) => ({
            ...entry,
            count: entry.key === 'assigned' ? inbox.data?.total : rows?.[entry.key].length,
          }))}
          value={tab}
          onChange={(key) =>
            change({ tab: key === 'assigned' ? null : key, request: null, form: null })
          }
        />
      }
    />
  )
  if (rows === undefined) {
    return (
      <Page body="fill" header={header}>
        {inbox.problem !== undefined ? (
          <ErrorState
            problem={inbox.problem}
            what="The inbox"
            onRetry={() => void inbox.reload()}
          />
        ) : (
          <div className={css.body} aria-busy="true">
            {slow ? (
              <>
                <div className={css.side} style={{ inlineSize: phone ? '100%' : 420 }}>
                  <InboxSkeleton />
                </div>
                {phone ? null : (
                  <div className={`${css.pane} ${css.waiting}`}>
                    <TextSkeleton lines={8} />
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </Page>
    )
  }
  // A phone shows the list or one request; the request takes the whole screen.
  return (
    <Work
      key={tab}
      tab={tab}
      all={rows}
      header={phone && open !== null ? undefined : header}
      phone={phone}
    />
  )
}

/** One turn of the reader at a request: when it comes back later, it is another one. */
const turnOf = (row: InboxRow): string => `${row.currentStep} ${row.stepSince}`

function Work(props: {
  readonly tab: InboxTab
  readonly all: InboxRows
  readonly header: ReactNode
  readonly phone: boolean
}): ReactNode {
  const { tab, all, phone } = props
  const [search, change] = useSearch()
  const now = useNow()
  const [sort, setSort] = usePref<InboxSort>('inbox.sort', 'due')
  const form = search.get('form') ?? ''
  const wanted = search.get('request') ?? undefined
  const root = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLElement>(null)
  const side = useResizable({
    defaultSize: 420,
    minSize: 340,
    maxSize: 560,
    autoSaveId: 'coforms.inbox',
  })

  // What this person decided here leaves at once; the server follows.
  const [decided, setDecided] = useState<ReadonlyMap<string, string>>(new Map())
  const present = useMemo(
    () => all[tab].filter((row) => decided.get(row.id) !== turnOf(row)),
    [all, tab, decided]
  )
  const steady = useSteadyRows(present)
  // A selected request that somebody else moved stays until the next one is chosen.
  const last = useRef<InboxRow | undefined>(undefined)
  const found = steady.rows.find((row) => row.id === wanted || row.number === wanted)
  if (found !== undefined) last.current = found
  const kept =
    found === undefined &&
    last.current !== undefined &&
    last.current.id === wanted &&
    !decided.has(last.current.id)
      ? last.current
      : undefined
  const shown = useMemo(() => {
    const rows = kept === undefined ? steady.rows : [...steady.rows, kept]
    return form === '' ? rows : rows.filter((row) => row.flowSlug === form)
  }, [steady.rows, kept, form])
  const groups = useMemo(() => groupInbox(shown, sort, now), [shown, sort, now])
  const order = useMemo(() => groups.flatMap((group) => group.rows.map((row) => row.id)), [groups])
  // The page of a request leads back here and offers the next one.
  useEffect(
    () =>
      writeTrail({
        label: 'Inbox',
        items: groups.flatMap((group) => group.rows.map((row) => row.number)),
        href: to.inbox(),
      }),
    [groups]
  )
  const selected = found?.id ?? kept?.id ?? (phone ? wanted : (wanted ?? order[0]))

  const [result, setResult] = useState<Result | undefined>(undefined)
  const select = useCallback(
    (id: string | undefined, options: { readonly push?: boolean } = {}) =>
      change({ request: id ?? null }, options),
    [change]
  )
  // The address names the request that shows, so a reload opens the same one.
  useEffect(() => {
    if (!phone && wanted === undefined && order[0] !== undefined) select(order[0])
  }, [phone, wanted, order, select])

  // The row takes the focus when it is there: one that comes back shows a moment later.
  const focusNext = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (focusNext.current === undefined) return
    const row = root.current?.querySelector<HTMLElement>(
      `[data-row="${CSS.escape(focusNext.current)}"]`
    )
    if (row === null || row === undefined) return
    focusNext.current = undefined
    row.focus({ preventScroll: true })
  })
  const [, render] = useState(0)
  const focusRow = (id: string): void => {
    focusNext.current = id
    render((turn) => turn + 1)
  }
  const goTo = (id: string | undefined): void => {
    if (id === undefined) return
    if (id !== selected) setResult(undefined)
    select(id)
    if (!phone) focusRow(id)
  }
  const move = (by: 1 | -1): void => {
    const at = selected === undefined ? -1 : order.indexOf(selected)
    goTo(order[Math.min(order.length - 1, Math.max(0, at + by))])
  }

  /* ---- A decision and the way back ---- */

  const onDecided = (done: Decided): void => {
    const id = done.instanceId
    const next = followingOf(order, id)
    const row = last.current?.id === id ? last.current : all[tab].find((one) => one.id === id)
    if (row !== undefined) setDecided((held) => new Map(held).set(id, turnOf(row)))
    if (next === undefined) select(undefined)
    else goTo(next)
    const title = `${done.past} “${done.subject}”`
    const back = done.undo
    setResult({
      title,
      detail: done.detail,
      undo:
        back === undefined
          ? undefined
          : async () => {
              setResult({ title, detail: 'Taking it back' })
              const problem = await back()
              if (problem !== undefined) {
                setResult({ title: `${done.number} was not taken back`, detail: problem.message })
                return
              }
              setDecided((held) => new Map([...held].filter(([other]) => other !== id)))
              steady.admit(id)
              goTo(id)
              setResult({ title: `${done.number} is back with you`, detail: done.subject })
            },
    })
  }

  const list = order.length > 0
  useShortcut({ keys: 'j', label: 'Next request', group: 'Inbox' }, () => move(1), { when: list })
  useShortcut({ keys: 'k', label: 'Previous request', group: 'Inbox' }, () => move(-1), {
    when: list,
  })
  useShortcut({ keys: 'e', label: 'Skip to the next', group: 'Inbox' }, () => move(1), {
    when: list,
  })
  useShortcut(
    { keys: 'u', label: 'Undo the last decision', group: 'Inbox' },
    () => void result?.undo?.(),
    { when: result?.undo !== undefined }
  )
  useShortcut(
    { keys: 'Escape', label: 'Back to the list', group: 'Inbox' },
    () => selected !== undefined && focusRow(selected),
    // Also out of an answer that the reader began to write.
    { when: list && !phone, inFields: true }
  )

  /* ---- Read and unread ---- */

  const notes = useNotifications(UNREAD, 100)
  const items = notes.data?.items
  const unread = useMemo(() => new Set(items?.map((note) => note.request.id)), [items])
  useEffect(() => {
    const ids = items?.filter((note) => note.request.id === selected).map((note) => note.id) ?? []
    if (ids.length === 0 || (phone && wanted === undefined)) return
    const timer = setTimeout(() => void markRead({ ids }), READ_AFTER_MS)
    return () => clearTimeout(timer)
  }, [items, selected, phone, wanted])

  const left = (row: InboxRow): string | undefined => {
    if (row !== kept) return undefined
    const now = INBOX_TABS.find((entry) => all[entry.key].some((other) => other.id === row.id))
    return now === undefined ? 'No longer with you' : `Now in ${now.label}`
  }
  const forms = useMemo(
    () =>
      [...new Map(all[tab].map((row) => [row.flowSlug, row.flowTitle ?? humanize(row.flowSlug)]))]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [all, tab]
  )

  if (phone && wanted !== undefined) {
    const at = order.indexOf(selected ?? '')
    return (
      <div className={css.reader}>
        <div className={css.readerBar}>
          <Button
            label="Inbox"
            variant="ghost"
            icon={<Icon icon="chevronLeft" size="sm" />}
            onClick={() => select(undefined)}
          />
          {at < 0 ? null : <span className={css.place}>{`${at + 1} of ${order.length}`}</span>}
          <IconButton
            label="Previous request"
            variant="ghost"
            icon={<Icon icon="arrowUp" size="sm" />}
            isDisabled={at <= 0}
            onClick={() => move(-1)}
          />
          <IconButton
            label="Next request"
            variant="ghost"
            icon={<Icon icon="arrowDown" size="sm" />}
            isDisabled={at < 0 || at >= order.length - 1}
            onClick={() => move(1)}
          />
        </div>
        <ResultBar result={result} onClose={() => setResult(undefined)} />
        <div className={css.pane}>
          <RequestView key={wanted} id={wanted} place="pane" onDecided={onDecided} />
        </div>
      </div>
    )
  }

  if (all[tab].length === 0 && kept === undefined) {
    return (
      <Page body="fill" header={props.header}>
        <ResultBar result={result} onClose={() => setResult(undefined)} />
        <div className={css.body}>
          <Nothing tab={tab} all={all} />
        </div>
      </Page>
    )
  }
  return (
    <Page body="fill" header={props.header}>
      <div ref={root} className={css.body}>
        <div className={css.side} style={phone ? undefined : { inlineSize: side.size }}>
          {phone ? <ResultBar result={result} onClose={() => setResult(undefined)} /> : null}
          <div className={css.tools}>
            <Selector
              label="Form"
              isLabelHidden
              size="sm"
              variant="secondary"
              value={form === '' ? null : form}
              placeholder="All forms"
              hasClear
              onChange={(value: string | null) => change({ form: value, request: null })}
              options={forms}
              data-filter="form"
            />
            <Selector
              label="Order"
              isLabelHidden
              size="sm"
              variant="secondary"
              value={sort}
              onChange={(value) => setSort((value ?? 'due') as InboxSort)}
              options={INBOX_SORTS.map((option) => ({ ...option }))}
            />
          </div>
          {steady.fresh === 0 ? null : (
            <div className={css.fresh} role="status" data-fresh={steady.fresh}>
              <span>{count(steady.fresh, 'new request')}</span>
              <Button label="Show" size="sm" variant="ghost" onClick={steady.showAll} />
            </div>
          )}
          {shown.length === 0 ? (
            <EmptyState
              compact
              title="No request from this form"
              action={<Button label="Show all forms" onClick={() => change({ form: null })} />}
            />
          ) : (
            <InboxList
              label={INBOX_TABS.find((entry) => entry.key === tab)?.label ?? ''}
              groups={groups}
              selected={phone ? undefined : selected}
              unread={unread}
              left={left}
              onSelect={(id) => {
                if (id !== selected) setResult(undefined)
                select(id, { push: phone })
              }}
              onOpen={() => pane.current?.focus()}
              onMove={move}
              phone={phone}
            />
          )}
        </div>
        {phone ? null : (
          <>
            <ResizeHandle
              direction="horizontal"
              hasDivider
              isAlwaysVisible={false}
              resizable={side.props}
              label="Resize the list"
            />
            <section
              ref={pane}
              className={css.pane}
              tabIndex={-1}
              aria-label="Selected request"
              data-inbox-pane=""
            >
              <ResultBar result={result} onClose={() => setResult(undefined)} />
              {selected === undefined ? null : (
                <RequestView key={selected} id={selected} place="pane" onDecided={onDecided} />
              )}
            </section>
          </>
        )}
      </div>
    </Page>
  )
}

/** Long enough to read it and to change one's mind. */
const RESULT_MS = 12_000

/** What the last decision did, with the way back, in a place that covers nothing. */
interface Result {
  readonly title: string
  readonly detail: string | undefined
  readonly undo?: (() => Promise<void>) | undefined
}

function ResultBar(props: {
  readonly result: Result | undefined
  readonly onClose: () => void
}): ReactNode {
  const { result, onClose } = props
  const phone = usePhone()
  // It says what just happened, so it goes when that is a while ago, except under the pointer or the focus.
  const [held, setHeld] = useState(false)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (result === undefined || held) return
    const timer = setTimeout(() => close.current(), RESULT_MS)
    return () => clearTimeout(timer)
  }, [result, held])
  return (
    <div
      role="status"
      className={result === undefined ? undefined : css.result}
      data-result=""
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {result === undefined ? null : (
        <>
          <span className={css.resultWords}>
            <strong>{result.title}</strong>
            {result.detail === undefined ? null : <span>{result.detail}</span>}
          </span>
          {result.undo === undefined ? null : (
            <Button
              label="Undo"
              size="sm"
              data-undo-decision=""
              {...(phone ? {} : { endContent: <Kbd keys="u" /> })}
              onClick={() => void result.undo?.()}
            />
          )}
          <IconButton
            label="Close"
            size="sm"
            variant="ghost"
            icon={<Icon icon="close" size="sm" />}
            onClick={onClose}
          />
        </>
      )}
    </div>
  )
}

/** Nothing under a tab: the fact, and what to do instead. */
function Nothing({ tab, all }: { readonly tab: InboxTab; readonly all: InboxRows }): ReactNode {
  const others = all.others.length
  const start = <Button label="New request" href={to.newRequest()} />
  if (tab === 'unclaimed') {
    return (
      <EmptyState
        title="Nothing is unclaimed"
        description="Requests for a team that you belong to show here until one of you claims them."
        action={<Button label="Go to Assigned to me" href={to.inbox()} />}
      />
    )
  }
  if (tab === 'returned') {
    return (
      <EmptyState
        title="Nothing was returned to you"
        description="A request of yours shows here when an approver asks for changes."
        action={<Button label="My requests" href={to.requests({ view: 'mine' })} />}
      />
    )
  }
  if (tab === 'others') {
    return (
      <EmptyState
        title="You have no open requests"
        description="Requests that you submit show here until they are completed."
        action={start}
      />
    )
  }
  return (
    <EmptyState
      title="Nothing is waiting on you"
      description={
        others > 0
          ? `${count(others, 'request')} of yours ${others === 1 ? 'is' : 'are'} with other people.`
          : 'Requests that need your decision show here.'
      }
      action={
        others > 0 ? <Button label="Waiting on others" href={`${to.inbox()}?tab=others`} /> : start
      }
    />
  )
}
