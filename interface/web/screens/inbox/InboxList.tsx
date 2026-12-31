// The list of the inbox: two lines for each request, under headings by due.
// One row holds the focus, as in a mail client: the arrows, J and K move it.

import { Icon } from '@astryxdesign/core/Icon'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'
import type { InboxGroup, InboxRow } from '../../data/inbox.js'
import { awayWords, forPerson } from '../../lib/away.js'
import { placeWords } from '../../lib/parts.js'
import { amount, commentWords, duration, humanize } from '../../lib/words.js'
import { CommentIcon } from '../../ui/icons.js'
import { Due, Face, useNow } from '../../ui/status.js'
import css from './inbox.module.css'

export function InboxList(props: {
  readonly label: string
  readonly groups: readonly InboxGroup[]
  readonly selected: string | undefined
  readonly unread: ReadonlySet<string>
  /** Why a row still shows that is not in this list any more. */
  readonly left: (row: InboxRow) => string | undefined
  readonly onSelect: (id: string) => void
  /** Enter on the row that is selected already: go on into the request. */
  readonly onOpen: () => void
  readonly onMove: (by: 1 | -1) => void
  readonly phone: boolean
}): ReactNode {
  const { groups, selected, phone } = props
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected === undefined || phone) return
    list.current
      ?.querySelector(`[data-row="${CSS.escape(selected)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [selected, phone])
  const keys = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : undefined
    if (by === undefined) return
    event.preventDefault()
    props.onMove(by)
  }
  // Without a selection the first row takes the Tab key.
  const reached = selected ?? groups[0]?.rows[0]?.id
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the buttons inside
    <div ref={list} className={css.list} onKeyDown={keys} data-inbox-list="">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.label === '' ? props.label : group.label}>
          {group.label === '' ? null : (
            <h2 className={css.group} data-group={group.key}>
              {group.label} <span>{group.rows.length}</span>
            </h2>
          )}
          <ul className={css.rows}>
            {group.rows.map((row) => (
              <li key={row.id}>
                <Row
                  row={row}
                  selected={row.id === selected}
                  reached={phone || row.id === reached}
                  unread={props.unread.has(row.id)}
                  left={props.left(row)}
                  onPress={(byKey) =>
                    byKey && row.id === selected ? props.onOpen() : props.onSelect(row.id)
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Row(props: {
  readonly row: InboxRow
  readonly selected: boolean
  readonly reached: boolean
  readonly unread: boolean
  readonly left: string | undefined
  readonly onPress: (byKey: boolean) => void
}): ReactNode {
  const { row, unread, left } = props
  const now = useNow()
  const form = row.flowTitle ?? humanize(row.flowSlug)
  const others = row.part === 'others'
  // The parts that wait for the reader, or for the others (WF-6): "Reviews: Legal".
  const parts = others
    ? row.parts
    : row.parts?.filter((part) => row.myParts?.includes(part.key) === true)
  const step = placeWords(row.stepLabel ?? humanize(row.currentStep ?? ''), parts)
  const holder = row.holder ?? row.assignees[0]
  const person = others ? holder : row.part === 'returned' ? undefined : row.starter
  const more = others && row.holder === undefined ? row.assigneeCount - 1 : 0
  const comments = row.comments ?? 0
  return (
    <button
      type="button"
      className={css.row}
      data-row={row.id}
      data-unread={unread ? '' : undefined}
      data-left={left === undefined ? undefined : ''}
      aria-current={props.selected ? 'true' : undefined}
      tabIndex={props.reached ? 0 : -1}
      onClick={(event) => props.onPress(event.detail === 0)}
    >
      <span className={css.mark}>
        {unread ? (
          <>
            <span className={css.dot} />
            <span className="sr-only">Unread. </span>
          </>
        ) : null}
      </span>
      <span className={css.line}>
        <span className={css.subject} title={row.subject}>
          {row.subject}
        </span>
        <span className={css.end}>
          {left === undefined ? <Due at={row.dueAt} /> : <span className={css.quiet}>{left}</span>}
        </span>
      </span>
      <span className={css.line}>
        <span className={css.facts}>
          {person === undefined ? null : (
            <span aria-hidden="true" className={css.avatar}>
              <Face name={person.displayName} size={16} />
            </span>
          )}
          <span className="truncate">
            {/* What it costs decides what to open first, so it is never the part that is cut. */}
            {row.amount === undefined ? null : (
              <>
                <span className={`tnum ${css.amount}`} data-amount="">
                  {amount(row.amount.value, row.amount.currency)}
                </span>
                {' · '}
              </>
            )}
            {row.standsFor === undefined ? null : (
              <strong className={css.inPlace} data-stands-for="">
                {`${forPerson(row.standsFor).trim()} · `}
              </strong>
            )}
            {row.part === 'returned'
              ? `${form} · Change and submit again`
              : others
                ? `With ${person?.displayName ?? 'nobody'}${more > 0 ? ` +${more}` : ''}${more > 0 || person?.away === undefined ? '' : `, ${awayWords(person.away, now)}`}`
                : (person?.displayName ?? '')}
            {row.part === 'returned' ? null : ` · ${form} · ${step}`}
          </span>
        </span>
        <span className={css.end}>
          {comments === 0 ? null : (
            <span
              className={css.comments}
              data-comment-count={comments}
              data-new={row.newComments === undefined ? undefined : ''}
            >
              <Icon icon={CommentIcon} size="xsm" color="inherit" />
              <span aria-hidden="true">{comments}</span>
              <span className="sr-only">{`${commentWords(row)}. `}</span>
            </span>
          )}
          {row.part === 'unclaimed' ? <span className={css.quiet}>Unclaimed</span> : null}
          {row.stepSince === undefined ? null : (
            <Tooltip content={`At this step for ${duration(now - row.stepSince)}`}>
              <span className="tnum">{waited(now - row.stepSince)}</span>
            </Tooltip>
          )}
        </span>
      </span>
    </button>
  )
}

/** How long, in one unit: the row has room for no more. */
const waited = (ms: number): string => duration(ms).split(' ').slice(0, 2).join(' ')

export function InboxSkeleton(): ReactNode {
  return (
    <div className={css.list} aria-hidden="true">
      <div className={css.group}>
        <Skeleton width={72} height={12} />
      </div>
      {Array.from({ length: 8 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows that are on their way have no identity
        <div className={css.row} key={index}>
          <span className={css.mark} />
          <span className={css.line}>
            <Skeleton width={`${[62, 48, 70][index % 3]}%`} height={13} index={index} />
            <Skeleton width={56} height={12} index={index} />
          </span>
          <span className={css.line}>
            <Skeleton width={`${[74, 80, 66][index % 3]}%`} height={11} index={index} />
          </span>
        </div>
      ))}
    </div>
  )
}
