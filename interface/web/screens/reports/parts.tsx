// The parts that both reports share: the period, the row of figures, a number
// that opens what it counts, and the list of those requests.

import { Button } from '@astryxdesign/core/Button'
import { DateRangeInput } from '@astryxdesign/core/DateRangeInput'
import { Link } from '@astryxdesign/core/Link'
import { List, ListItem } from '@astryxdesign/core/List'
import { Selector } from '@astryxdesign/core/Selector'
import { Skeleton } from '@astryxdesign/core/Skeleton'
import { type ComponentProps, type ReactNode, useState } from 'react'
import type { Submission } from '../../../client/client.js'
import { to } from '../../lib/addresses.js'
import { useSearch } from '../../lib/router.js'
import { count, duration, statusOf } from '../../lib/words.js'
import { SideSheet } from '../../ui/dialogs.js'
import { EmptyState, TextSkeleton } from '../../ui/page.js'
import { Due, None, StatusText, useNow, When } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { type Chosen, DAY, dayText, isOpen, PERIODS, periodWords, tookMs } from './report.js'
import css from './reports.module.css'

/** The period of the page, in its address, and the words of what it compares. */
export function PeriodFilter(props: {
  readonly chosen: Chosen
  readonly children?: ReactNode
}): ReactNode {
  const { chosen } = props
  const [, change] = useSearch()
  const now = useNow()
  type Day = NonNullable<ComponentProps<typeof DateRangeInput>['value']>['start']
  return (
    <div className={css.filters}>
      <Selector
        label="Period"
        isLabelHidden
        size="sm"
        variant="secondary"
        value={chosen.key}
        data-filter="period"
        onChange={(value: string | null) =>
          change({
            period: value === '90' ? null : value,
            show: null,
            // A custom period starts from the one that shows.
            from: value === 'custom' ? dayText(chosen.period.from) : null,
            to: value === 'custom' ? dayText(chosen.period.to - DAY) : null,
          })
        }
        options={PERIODS.map((entry) => ({ ...entry }))}
      />
      {chosen.key !== 'custom' ? null : (
        <DateRangeInput
          label="Days"
          isLabelHidden
          size="sm"
          hasClear={false}
          max={dayText(now) as Day}
          value={{
            start: dayText(chosen.period.from) as Day,
            end: dayText(chosen.period.to - DAY) as Day,
          }}
          onChange={(range) =>
            range !== null &&
            change({ period: 'custom', from: range.start, to: range.end, show: null })
          }
        />
      )}
      {props.children}
      <span className={css.span} data-period="">
        {`${periodWords(chosen.period, now)}, compared with ${periodWords(chosen.before, now)}`}
      </span>
    </div>
  )
}

export interface Figure {
  readonly key: string
  readonly label: string
  readonly value: ReactNode
  /** Under the value: the comparison, or what the figure covers. */
  readonly note?: ReactNode
  readonly late?: boolean
}

/** The few numbers of the page, each with its name, its comparison and its requests. */
export function Figures({ figures }: { readonly figures: readonly Figure[] }): ReactNode {
  return (
    <dl className={css.figures}>
      {figures.map((figure) => (
        <div key={figure.key} data-figure={figure.key}>
          <dt>{figure.label}</dt>
          <dd className={css.value} data-late={figure.late === true ? '' : undefined}>
            {figure.value}
          </dd>
          {figure.note === undefined ? null : <dd className={css.figureNote}>{figure.note}</dd>}
        </div>
      ))}
    </dl>
  )
}

/** A count that opens the requests it counts; a zero opens nothing. */
export function Opens(props: {
  readonly count: number
  /** The page that lists them. */
  readonly href?: string
  /** Or the list on this page, by its name in the address. */
  readonly show?: string
  readonly label: string
  readonly late?: boolean
}): ReactNode {
  const [search] = useSearch()
  const text = props.count.toLocaleString()
  if (props.count === 0) return <span className={css.zero}>0</span>
  const query = new URLSearchParams(search)
  if (props.show !== undefined) query.set('show', props.show)
  return (
    <Link
      type="inherit"
      href={props.href ?? `?${query}`}
      aria-label={`${text} ${props.label}`}
      className={`${css.opens} tnum`}
      data-late={props.late === true ? '' : undefined}
      data-opens={props.show ?? ''}
    >
      {text}
    </Link>
  )
}

/** The requests behind a number, beside the report; the address holds which. */
export function Behind(props: {
  readonly title: string
  readonly about?: string
  readonly rows: readonly Submission[] | undefined
  /** The page that lists the same ones, when there is one. */
  readonly href?: string
}): ReactNode {
  const [, change] = useSearch()
  const [most, setMost] = useState(50)
  const phone = usePhone()
  const { rows } = props
  return (
    <SideSheet open title={props.title} width={520} onClose={() => change({ show: null })}>
      <div className={css.behind} data-behind={rows?.length}>
        {phone ? <h2 className={css.sheetTitle}>{props.title}</h2> : null}
        {props.about === undefined ? null : <p className={css.quiet}>{props.about}</p>}
        {rows === undefined ? (
          <TextSkeleton lines={8} />
        ) : rows.length === 0 ? (
          <EmptyState title="No requests" compact />
        ) : (
          <>
            <p className={css.quiet}>
              {count(rows.length, 'request')}
              {props.href === undefined ? null : (
                <>
                  {' · '}
                  <Link href={props.href}>Open in Requests</Link>
                </>
              )}
            </p>
            <List hasDividers edge="flush" density="compact" aria-label={props.title}>
              {rows.slice(0, most).map((row) => (
                <ListItem
                  key={row.id}
                  href={to.request(row.number)}
                  data-row={row.id}
                  label={row.subject}
                  description={
                    <span className={css.facts}>
                      <span className="tnum">{row.number}</span>
                      <span>{row.starter.displayName}</span>
                      <StatusText status={statusOf(row)} />
                    </span>
                  }
                  endContent={
                    <span className={css.took}>
                      {isOpen(row) ? (
                        <Due at={row.dueAt} />
                      ) : row.doneAt === undefined ? (
                        <When at={row.submittedAt} />
                      ) : (
                        duration(tookMs(row))
                      )}
                    </span>
                  }
                />
              ))}
            </List>
            {rows.length <= most ? null : (
              <Button
                label={`Show ${Math.min(50, rows.length - most)} more`}
                size="sm"
                onClick={() => setMost(most + 50)}
              />
            )}
          </>
        )}
      </div>
    </SideSheet>
  )
}

/** A time, or an en dash with the reason. */
export function Took({
  ms,
  few = 'Too few for a median',
}: {
  readonly ms: number | undefined
  readonly few?: string
}): ReactNode {
  return ms === undefined ? <None label={few} /> : <span className="tnum">{duration(ms)}</span>
}

/** Save some text as a file. */
export function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The frame of a report that is on its way. */
export function ReportSkeleton(): ReactNode {
  return (
    <div className={css.skeleton} aria-hidden="true">
      <Skeleton width="46%" height={20} />
      <div className={css.figures}>
        {[0, 1, 2, 3, 4].map((each) => (
          <div key={each}>
            <Skeleton width={80} height={12} index={each} />
            <Skeleton width={56} height={24} index={each} />
            <Skeleton width={110} height={12} index={each} />
          </div>
        ))}
      </div>
      <Skeleton width="100%" height={224} />
      <TextSkeleton lines={6} />
    </div>
  )
}
