// Reports across forms (SCREENS.md 3.8), for a manager once a week: what is late
// now and where, whether the times are kept, which steps are slow, and how much
// is open with whom. It never ranks people by speed (VT-9).

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo, useState } from 'react'
import { weekLabel } from '../../../app/performance.js'
import { exportReportUrl, type Report as ReportRead } from '../../../client/client.js'
import { MOST_REQUESTS, useListed, useOpenOf, useOverview } from '../../data/reports.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { navigate, useSearch } from '../../lib/router.js'
import { count, dateLocale, humanize } from '../../lib/words.js'
import { ChartFrame } from '../../ui/charts/frame.js'
import { LineChart } from '../../ui/charts/LineChart.js'
import { DownloadIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, Page, PageHeader, useSlow } from '../../ui/page.js'
import { Person, useNow } from '../../ui/status.js'
import { type NumberColumn, NumbersTable } from './NumbersTable.js'
import { Behind, type Figure, Figures, Opens, PeriodFilter, ReportSkeleton, Took } from './parts.js'
import {
  type Chosen,
  countChange,
  dayText,
  finishedIn,
  lateNowLine,
  noCompare,
  onTimeOf,
  percent,
  periodOf,
  periodWords,
  type StepNumbers,
  type StepRow,
  shareChange,
  shareOf,
  slowestPart,
  stepsOfAll,
  submittedIn,
  timeChange,
} from './report.js'
import css from './reports.module.css'

export default function OverviewPage(): ReactNode {
  const [search] = useSearch()
  const now = useNow()
  const chosen = useMemo(() => periodOf(search, now), [search, now])
  const read = useOverview(chosen.period, chosen.before)
  const forms = useForms()
  const slow = useSlow(read.loading)
  const { data } = read
  return (
    <Page
      header={
        <PageHeader
          title="Reports"
          acts={
            data === undefined || data.forms.length === 0
              ? []
              : [
                  {
                    label: 'Export CSV',
                    icon: DownloadIcon,
                    href: exportReportUrl(
                      dayText(chosen.period.from),
                      dayText(chosen.period.to - 1)
                    ),
                    mark: 'data-export',
                  },
                ]
          }
        />
      }
    >
      <div className={css.report} data-previous={read.previous ? '' : undefined}>
        <PeriodFilter chosen={chosen}>
          <Selector
            label="Form"
            isLabelHidden
            size="sm"
            variant="secondary"
            value={null}
            placeholder="All forms"
            hasClear
            hasSearch={(forms.data?.length ?? 0) > 8}
            data-filter="form"
            onChange={(value: string | null) => {
              if (value !== null) navigate(`${to.reports(value)}${window.location.search}`)
            }}
            options={(data?.forms ?? []).map((form) => ({ value: form.slug, label: form.title }))}
          />
        </PeriodFilter>
        {data !== undefined ? (
          <Report data={data} chosen={chosen} now={now} />
        ) : read.problem !== undefined ? (
          <ErrorState problem={read.problem} what="The report" onRetry={() => void read.reload()} />
        ) : slow ? (
          <ReportSkeleton />
        ) : null}
      </div>
    </Page>
  )
}

interface FormRow {
  readonly slug: string
  readonly title: string
  readonly submitted: number
  readonly finished: number
  readonly medianMs: number | undefined
  readonly slowestMs: number | undefined
  readonly onTime: number | undefined
  /** The requests that a step sent back in the period. */
  readonly returned: number
  readonly rejected: number | undefined
  readonly open: number
  readonly overdue: number
}

const formRows = (report: ReportRead): readonly FormRow[] =>
  report.forms.map((form) => ({
    slug: form.slug,
    title: form.title,
    submitted: form.submitted,
    finished: form.completed + form.rejected,
    medianMs: form.time.medianMs,
    slowestMs: form.time.slowestTenthMs,
    onTime: onTimeOf(form),
    returned: form.returned,
    rejected: shareOf(form.rejected, form.completed + form.rejected),
    open: form.open,
    overdue: form.overdue,
  }))

function Report(props: {
  readonly data: ReportRead
  readonly chosen: Chosen
  readonly now: number
}): ReactNode {
  const { data, chosen, now } = props
  const { period, before } = chosen
  const { forms, totals, before: earlier } = data
  const steps = useMemo(() => stepsOfAll(data), [data])
  const table = useMemo(() => formRows(data), [data])
  const weeks = data.weeks.map((week) => ({
    from: week.from,
    started: week.submitted,
    finished: week.completed + week.rejected,
  }))
  if (forms.length === 0) {
    return (
      <EmptyState
        title="No requests to report on"
        description="Reports count the requests that you may open: the ones you submitted or work on, and all of a form that you own."
        action={<Button label="Go to Requests" href={to.requests()} />}
      />
    )
  }
  const finished = totals.completed + totals.rejected
  const finishedBefore = earlier.completed + earlier.rejected
  const medianMs = totals.time.medianMs
  const medianBefore = earlier.time.medianMs
  const gap = noCompare(before, data.first)
  const against = (words: string): string | undefined => (gap === 'none' ? undefined : words)
  const onTime = onTimeOf(totals)
  const onTimeBefore = onTimeOf(earlier)
  const partial = forms.filter((form) => form.partial)
  const figures: readonly Figure[] = [
    {
      key: 'overdue',
      label: 'Overdue now',
      value: (
        <Opens
          count={totals.overdue}
          href={to.requests({ status: 'overdue' })}
          label="overdue requests"
          late
        />
      ),
      note: `of ${count(totals.open, 'open request')}`,
    },
    {
      key: 'submitted',
      label: 'Submitted',
      value: <Opens count={totals.submitted} show="submitted" label="requests submitted" />,
      note: against(countChange(totals.submitted, earlier.submitted)),
    },
    {
      key: 'finished',
      label: 'Finished',
      value: <Opens count={finished} show="finished" label="requests finished" />,
      note: against(countChange(finished, finishedBefore)),
    },
    {
      key: 'median',
      label: 'Median time to finish',
      value: <Took ms={medianMs} />,
      note:
        medianMs === undefined
          ? 'Too few for a median'
          : medianBefore === undefined
            ? undefined
            : against(timeChange(medianMs, medianBefore)),
    },
    {
      key: 'on-time',
      label: 'Steps done on time',
      value: onTime === undefined ? <Took ms={undefined} few="Too few steps" /> : percent(onTime),
      note:
        onTime === undefined || onTimeBefore === undefined
          ? undefined
          : against(shareChange(onTime, onTimeBefore)),
    },
  ]
  return (
    <>
      <div className={css.lead}>
        <p className={css.finding} data-finding="">
          {lateNowLine(steps)}
        </p>
        {gap === 'part' && data.first !== undefined ? (
          <p className={css.quiet}>
            {`The first request is from ${periodWords({ from: data.first, to: data.first + 86_400_000 }, now)}, so the period before is not complete.`}
          </p>
        ) : gap === 'none' ? (
          <p className={css.quiet}>There are no requests in the period before to compare with.</p>
        ) : null}
      </div>
      {partial.length === 0 ? null : (
        <Banner
          status="info"
          title="These figures cover only requests that you can open"
          description={
            partial.length === forms.length
              ? 'That is the requests that you submitted or work on.'
              : `They are complete for ${forms
                  .filter((form) => !form.partial)
                  .map((form) => form.title)
                  .join(
                    ', '
                  )}. For the other forms they are the requests that you submitted or work on.`
          }
        />
      )}
      <Figures figures={figures} />
      <LateNow steps={steps} />
      <ChartFrame
        title="Submitted and finished"
        note="Requests per week, Monday to Sunday"
        name="weeks"
        table={{
          columns: ['Week of', 'Submitted', 'Finished'],
          rows: weeks.map((week) => [
            weekLabel({ ...week, ended: 0 }, dateLocale()),
            week.started,
            week.finished,
          ]),
        }}
      >
        <LineChart
          label="Requests submitted and finished, by week"
          ticks={weeks.map((week) => weekLabel({ ...week, ended: 0 }, dateLocale()))}
          names={weeks.map((week) => `Week of ${weekLabel({ ...week, ended: 0 }, dateLocale())}`)}
          lastIsPart={(weeks.at(-1)?.from ?? 0) + 7 * 86_400_000 > period.to}
          lines={[
            { label: 'Submitted', values: weeks.map((week) => week.started) },
            { label: 'Finished', values: weeks.map((week) => week.finished), strong: true },
          ]}
        />
      </ChartFrame>
      <section className={css.section} aria-label="By form">
        <div className={css.sectionHead}>
          <h2>By form</h2>
          <p className={css.quiet}>
            On time counts the steps that have a due time. Rejected counts the finished requests
          </p>
        </div>
        <NumbersTable
          label="By form"
          rows={table}
          rowKey={(row) => row.slug}
          columns={FORM_COLUMNS}
          phoneFirst="overdue"
          sort={{ key: 'overdue', descending: true }}
        />
      </section>
      <SlowSteps steps={steps} />
      <OpenWork people={peopleOfAll(data)} />
      <Shown data={data} chosen={chosen} />
    </>
  )
}

const share = (value: number | undefined): ReactNode =>
  value === undefined ? <Took ms={undefined} few="Too few to say" /> : percent(value)

const FORM_COLUMNS: readonly NumberColumn<FormRow>[] = [
  {
    key: 'title',
    label: 'Form',
    text: true,
    by: (row) => row.title,
    cell: (row) => (
      <Link href={`${to.reports(row.slug)}${keptPeriod()}`} data-form={row.slug}>
        {row.title}
      </Link>
    ),
  },
  {
    key: 'overdue',
    label: 'Overdue',
    width: 100,
    by: (row) => row.overdue,
    cell: (row) => (
      <Opens
        count={row.overdue}
        href={to.requests({ form: row.slug, status: 'overdue' })}
        label={`overdue requests of ${row.title}`}
        late
      />
    ),
  },
  {
    key: 'open',
    label: 'Open',
    width: 76,
    by: (row) => row.open,
    cell: (row) => (
      <Opens
        count={row.open}
        href={to.requests({ form: row.slug, status: 'waiting' })}
        label={`open requests of ${row.title}`}
      />
    ),
  },
  {
    key: 'submitted',
    label: 'Submitted',
    width: 112,
    by: (row) => row.submitted,
    cell: (row) => (
      <Opens
        count={row.submitted}
        show={`submitted:${row.slug}`}
        label={`requests of ${row.title} submitted`}
      />
    ),
  },
  {
    key: 'finished',
    label: 'Finished',
    width: 96,
    by: (row) => row.finished,
    cell: (row) => (
      <Opens
        count={row.finished}
        show={`finished:${row.slug}`}
        label={`requests of ${row.title} finished`}
      />
    ),
  },
  {
    key: 'median',
    label: 'Median time',
    width: 128,
    by: (row) => row.medianMs,
    cell: (row) => <Took ms={row.medianMs} />,
  },
  {
    key: 'slowest',
    label: 'Slowest tenth',
    width: 138,
    by: (row) => row.slowestMs,
    cell: (row) => <Took ms={row.slowestMs} />,
  },
  {
    key: 'onTime',
    label: 'On time',
    width: 88,
    by: (row) => row.onTime,
    cell: (row) => share(row.onTime),
  },
  {
    key: 'returned',
    label: 'Returned',
    width: 98,
    by: (row) => row.returned,
    cell: (row) => <span className="tnum">{row.returned}</span>,
  },
  {
    key: 'rejected',
    label: 'Rejected',
    width: 94,
    by: (row) => row.rejected,
    cell: (row) => share(row.rejected),
  },
]

/** The period of this page, for the address of another report. */
function keptPeriod(): string {
  const query = new URLSearchParams(window.location.search)
  for (const name of [...query.keys()]) {
    if (!['period', 'from', 'to'].includes(name)) query.delete(name)
  }
  return query.size === 0 ? '' : `?${query}`
}

type Steps = readonly StepRow<StepNumbers>[]

function LateNow({ steps }: { readonly steps: Steps }): ReactNode {
  const late = steps.filter((row) => row.step.overdue > 0)
  if (late.length === 0) return null
  return (
    <section className={css.section} aria-label="Overdue now">
      <h2>Where requests are overdue</h2>
      <NumbersTable
        label="Overdue now"
        rows={late}
        rowKey={(row) => row.id}
        phoneFirst="overdue"
        phoneDetail={(row) => row.form}
        sort={{ key: 'overdue', descending: true }}
        columns={[
          {
            key: 'step',
            label: 'Step',
            text: true,
            by: (row) => row.label,
            cell: (row) => row.label,
          },
          {
            key: 'form',
            label: 'Form',
            text: true,
            by: (row) => row.form,
            cell: (row) => row.form,
          },
          {
            key: 'overdue',
            label: 'Overdue',
            width: 100,
            by: (row) => row.step.overdue,
            cell: (row) => <OverdueAt row={row} />,
          },
          {
            key: 'open',
            label: 'Open',
            width: 76,
            by: (row) => row.step.open,
            cell: (row) => <OpenAt row={row} />,
          },
        ]}
      />
    </section>
  )
}

export const OverdueAt = ({ row }: { readonly row: StepRow<StepNumbers> }): ReactNode => (
  <Opens
    count={row.step.overdue}
    href={to.requests({ form: row.slug, step: row.step.key, status: 'overdue' })}
    label={`requests overdue at ${row.label}`}
    late
  />
)
export const OpenAt = ({ row }: { readonly row: StepRow<StepNumbers> }): ReactNode => (
  <Opens
    count={row.step.open}
    href={to.requests({ form: row.slug, step: row.step.key, status: 'waiting' })}
    label={`requests open at ${row.label}`}
  />
)

const SLOWEST = 8

function SlowSteps({ steps }: { readonly steps: Steps }): ReactNode {
  const slow = steps
    .filter((row) => !row.step.form && row.step.time.medianMs !== undefined)
    .sort((a, b) => (b.step.time.medianMs ?? 0) - (a.step.time.medianMs ?? 0))
    .slice(0, SLOWEST)
  return (
    <section className={css.section} aria-label="Slowest steps">
      <div className={css.sectionHead}>
        <h2>Slowest steps</h2>
        <p className={css.quiet}>Median time from the arrival at the step to the decision</p>
      </div>
      {slow.length === 0 ? (
        <p className={css.quiet}>
          No step finished five times in this period, too few for a median.
        </p>
      ) : (
        <NumbersTable
          label="Slowest steps"
          rows={slow}
          rowKey={(row) => row.id}
          phoneFirst="median"
          phoneDetail={(row) => row.form}
          sort={{ key: 'median', descending: true }}
          columns={[
            {
              key: 'step',
              label: 'Step',
              text: true,
              by: (row) => row.label,
              // Of the parts side by side, the one that the step waits for (WF-6).
              cell: (row) => {
                const part = slowestPart(row.step.parts)
                return part === undefined ? (
                  row.label
                ) : (
                  <span title={`${row.label}: ${part}`}>
                    {row.label} <span className={css.quiet}>{part}</span>
                  </span>
                )
              },
            },
            {
              key: 'form',
              label: 'Form',
              text: true,
              by: (row) => row.form,
              cell: (row) => (
                <Link href={`${to.reports(row.slug)}${keptPeriod()}`}>{row.form}</Link>
              ),
            },
            {
              key: 'median',
              label: 'Median time',
              width: 116,
              by: (row) => row.step.time.medianMs,
              cell: (row) => <Took ms={row.step.time.medianMs} />,
            },
            {
              key: 'waiting',
              label: 'Unclaimed',
              width: 134,
              by: (row) => row.step.waiting.medianMs,
              cell: (row) => <Took ms={row.step.waiting.medianMs} />,
            },
            {
              key: 'before',
              label: 'Period before',
              width: 134,
              by: (row) => row.before?.time.medianMs,
              cell: (row) => <Took ms={row.before?.time.medianMs} />,
            },
            {
              key: 'late',
              label: 'After due',
              width: 116,
              by: (row) => (row.step.passes === 0 ? 0 : row.step.late / row.step.passes),
              cell: (row) => (
                <span className="tnum">{`${row.step.late} of ${row.step.passes}`}</span>
              ),
            },
          ]}
        />
      )}
    </section>
  )
}

/** Who has how much open now. It knows no speed (VT-9). */
export interface WorkRow {
  readonly id: string
  readonly name: string
  readonly claimed: number
  readonly unclaimed: number
}

const peopleOfAll = (report: ReportRead): readonly WorkRow[] =>
  report.people.map(({ principal, open, mayTake }) => ({
    id: principal.id,
    name: principal.displayName,
    claimed: open,
    unclaimed: mayTake,
  }))

/** How many people show at first. */
const FIRST = 10

export function OpenWork({ people }: { readonly people: readonly WorkRow[] }): ReactNode {
  const rows = useMemo(
    () =>
      people
        .filter((row) => row.claimed + row.unclaimed > 0)
        .sort(
          (a, b) =>
            b.claimed + b.unclaimed - (a.claimed + a.unclaimed) ||
            b.claimed - a.claimed ||
            a.name.localeCompare(b.name)
        ),
    [people]
  )
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, FIRST)
  return (
    <section className={css.section} aria-label="Open work">
      <div className={css.sectionHead}>
        <h2>Open work now</h2>
        <p className={css.quiet}>Requests that each person can decide now</p>
      </div>
      <NumbersTable
        label="Open work now"
        narrow
        rows={shown}
        rowKey={(row) => row.id}
        phoneFirst="all"
        columns={[
          {
            key: 'person',
            label: 'Person',
            text: true,
            by: (row) => row.name,
            cell: (row) => <Person id={row.id} name={row.name} />,
          },
          {
            key: 'all',
            label: 'Assigned',
            width: 110,
            cell: (row) => (
              <Opens
                count={row.claimed + row.unclaimed}
                show={`person:${row.id}`}
                label={`open requests with ${row.name}`}
              />
            ),
          },
          {
            key: 'claimed',
            label: 'Claimed',
            width: 110,
            cell: (row) => <span className="tnum">{row.claimed}</span>,
          },
          {
            key: 'unclaimed',
            label: 'Unclaimed',
            width: 110,
            cell: (row) => <span className="tnum">{row.unclaimed}</span>,
          },
        ]}
      />
      {rows.length <= FIRST ? null : (
        <div>
          <Button
            label={all ? 'Show fewer' : `Show all ${rows.length} people`}
            size="sm"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          />
        </div>
      )}
    </section>
  )
}

/** The list behind the number that the address names. */
function Shown(props: { readonly data: ReportRead; readonly chosen: Chosen }): ReactNode {
  const { data, chosen } = props
  const [search] = useSearch()
  const now = useNow()
  const [kind = '', of = ''] = (search.get('show') ?? '').split(':')
  const lists = { submitted: submittedIn, finished: finishedIn } as const
  const pick = lists[kind as keyof typeof lists]
  const form = of === '' ? undefined : of
  const listed = useListed(chosen.period.from, form, pick !== undefined)
  if (kind === 'person') return <PersonSheet id={of} people={peopleOfAll(data)} />
  if (pick === undefined) return null
  const title = data.forms.find((entry) => entry.slug === form)?.title ?? 'All forms'
  return (
    <Behind
      title={humanize(kind)}
      about={`${title}, ${periodWords(chosen.period, now)}${
        listed.data?.cut === true
          ? `. The newest ${MOST_REQUESTS.toLocaleString()} requests are searched.`
          : ''
      }`}
      rows={listed.data === undefined ? undefined : pick(listed.data.rows, chosen.period)}
    />
  )
}

export function PersonSheet(props: {
  readonly id: string
  readonly people: readonly WorkRow[]
  readonly form?: string
}): ReactNode {
  const read = useOpenOf(props.id, props.form)
  const name = props.people.find((row) => row.id === props.id)?.name
  return (
    <Behind
      title={name === undefined ? 'Assigned' : `Assigned to ${name}`}
      about="Claimed by them, or free for them to claim"
      rows={read.data}
    />
  )
}
