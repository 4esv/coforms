// The report of one form (SCREENS.md 3.8). It answers in the order in which an
// owner asks: where does it wait, are the times kept, what comes back, did the
// last version help. Each picture has its numbers as a table.

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Link } from '@astryxdesign/core/Link'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo } from 'react'
import { weekLabel } from '../../../app/performance.js'
import { exportFlowUrl, type PerformanceStep, type Submission } from '../../../client/client.js'
import { MOST_REQUESTS, type OneForm, useFormReport } from '../../data/reports.js'
import { useForms } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { useLive } from '../../lib/live.js'
import { invalidate } from '../../lib/query.js'
import { navigate, type ScreenProps, useSearch } from '../../lib/router.js'
import { count, dateLocale, duration, humanize, refuses, returns } from '../../lib/words.js'
import { type BarPart, Bars, type BarTone } from '../../ui/charts/Bars.js'
import { type Dot, DotChart } from '../../ui/charts/DotChart.js'
import { ChartFrame } from '../../ui/charts/frame.js'
import { Histogram } from '../../ui/charts/Histogram.js'
import { LineChart } from '../../ui/charts/LineChart.js'
import { DownloadIcon } from '../../ui/icons.js'
import { EmptyState, ErrorState, Page, PageHeader, useSlow } from '../../ui/page.js'
import { useNow } from '../../ui/status.js'
import { type NumberColumn, NumbersTable } from './NumbersTable.js'
import { OpenAt, OpenWork, OverdueAt, PersonSheet, type WorkRow } from './OverviewPage.js'
import { Behind, type Figure, Figures, Opens, PeriodFilter, ReportSkeleton, Took } from './parts.js'
import {
  binsOf,
  type Chosen,
  countChange,
  DAY,
  dayText,
  fewWords,
  finishedIn,
  firstRequest,
  lateHereLine,
  lateStepLine,
  medianOf,
  monthMedians,
  noCompare,
  outcomesLine,
  outcomeWord,
  type PartRow,
  partRows,
  percent,
  periodOf,
  periodWords,
  type StepRow,
  shareChange,
  shareOf,
  slowestPart,
  stepRows,
  submittedIn,
  timeChange,
  tookMs,
  waitLine,
  wasRejected,
  wasReturned,
} from './report.js'
import css from './reports.module.css'

export default function FormReportPage({ params }: ScreenProps): ReactNode {
  const slug = params.form ?? ''
  const [search, change] = useSearch()
  const now = useNow()
  const chosen = useMemo(() => periodOf(search, now), [search, now])
  const wanted = Number(search.get('version') ?? Number.NaN)
  const version = Number.isInteger(wanted) && wanted > 0 ? wanted : undefined
  const read = useFormReport(slug, chosen.period, chosen.before, version)
  useLive({ flow: slug }, () => invalidate('reports', 'form', slug))
  const slow = useSlow(read.loading)
  const forms = useForms()
  const { data } = read
  const title =
    data?.title ?? forms.data?.find((form) => form.slug === slug)?.title ?? humanize(slug)
  return (
    <Page
      header={
        <PageHeader
          title={title}
          parent={{ label: 'Reports', href: `${to.reports()}${keep(search)}` }}
          acts={
            data === undefined || data.now.versions.length === 0
              ? []
              : [
                  {
                    label: 'Export CSV',
                    icon: DownloadIcon,
                    href: exportFlowUrl(
                      slug,
                      dayText(chosen.period.from),
                      dayText(chosen.period.to - DAY),
                      version
                    ),
                    download: true,
                    mark: 'data-export',
                  },
                  { label: 'Open requests', href: to.requests({ form: slug }) },
                ]
          }
        />
      }
    >
      <div className={css.report} data-previous={read.previous ? '' : undefined}>
        <PeriodFilter chosen={chosen}>
          {(data?.now.versions.length ?? 0) < 2 && version === undefined ? null : (
            <Selector
              label="Version"
              isLabelHidden
              size="sm"
              variant="secondary"
              value={version === undefined ? null : String(version)}
              placeholder="All versions"
              hasClear
              data-filter="version"
              onChange={(value: string | null) => change({ version: value, show: null })}
              options={(data?.now.versions ?? []).map((entry) => ({
                value: String(entry.version),
                label: `Version ${entry.version}`,
              }))}
            />
          )}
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

const keep = (search: URLSearchParams): string => {
  const query = new URLSearchParams()
  for (const name of ['period', 'from', 'to']) {
    const value = search.get(name)
    if (value !== null) query.set(name, value)
  }
  return query.size === 0 ? '' : `?${query}`
}

function Report(props: {
  readonly data: OneForm
  readonly chosen: Chosen
  readonly now: number
}): ReactNode {
  const { data, chosen, now } = props
  const { period, before } = chosen
  const { rows } = data
  const { totals } = data.now
  const [, change] = useSearch()
  const steps = useMemo(() => stepRows(data), [data])
  const done = useMemo(() => finishedIn(rows, period), [rows, period])
  const doneBefore = useMemo(() => finishedIn(rows, before), [rows, before])
  const nothing =
    totals.started + totals.finished + totals.withdrawn + totals.cancelled === 0 &&
    steps.every((row) => row.step.passes === 0)
  if (data.now.versions.length === 0) {
    return (
      <EmptyState
        title="No requests to report on"
        description="There is no request of this form that you can open."
        action={<Button label="All reports" href={to.reports()} />}
      />
    )
  }
  if (nothing) {
    return (
      <EmptyState
        title="No requests in this period"
        {...(totals.open === 0
          ? {}
          : { description: `${count(totals.open, 'request')} from before it still open.` })}
        action={
          <Button
            label="Show the last 12 months"
            onClick={() => change({ period: '365', from: null, to: null })}
          />
        }
      />
    )
  }
  const first = firstRequest([data], before)
  const gap = noCompare(before, first)
  const old = data.before.totals
  const against = (words: string | undefined): string | undefined =>
    gap === 'none' ? undefined : words
  const overdue = steps.reduce((sum, row) => sum + row.step.overdue, 0)
  const returned = done.filter(wasReturned).length
  const rejected = done.filter(wasRejected).length
  const rate = (part: number, whole: number, partOld: number): string | undefined => {
    const share = shareOf(part, whole)
    const shareOld = shareOf(partOld, doneBefore.length)
    if (share === undefined) return `of ${count(whole, 'finished request')}`
    return shareOld === undefined
      ? `${part} of ${whole} finished`
      : `${part} of ${whole}, ${shareChange(share, shareOld)}`
  }
  const late = [lateHereLine(steps), lateStepLine(steps)].filter((line) => line !== undefined)
  const { endToEnd } = totals
  const figures: readonly Figure[] = [
    {
      key: 'overdue',
      label: 'Overdue now',
      value: (
        <Opens
          count={overdue}
          href={to.requests({ form: data.slug, status: 'overdue' })}
          label="overdue requests"
          late
        />
      ),
      note: (
        <>
          {'of '}
          <Link type="inherit" href={to.requests({ form: data.slug, status: 'waiting' })}>
            {count(totals.open, 'open request')}
          </Link>
        </>
      ),
    },
    {
      key: 'submitted',
      label: 'Submitted',
      value: <Opens count={totals.started} show="submitted" label="requests submitted" />,
      note: against(countChange(totals.started, old.started)),
    },
    {
      key: 'finished',
      label: 'Finished',
      value: <Opens count={totals.finished} show="finished" label="requests finished" />,
      note: against(countChange(totals.finished, old.finished)),
    },
    {
      key: 'median',
      label: 'Median time to finish',
      value: <Took ms={endToEnd.medianMs} />,
      note:
        endToEnd.medianMs === undefined
          ? 'Too few for a median'
          : old.endToEnd.medianMs === undefined
            ? undefined
            : against(timeChange(endToEnd.medianMs, old.endToEnd.medianMs)),
    },
    {
      key: 'returned',
      label: 'Returned for changes',
      value: (
        <ShareOpens part={returned} whole={done.length} show="returned" label="returned requests" />
      ),
      note: rate(returned, done.length, doneBefore.filter(wasReturned).length),
    },
    {
      key: 'rejected',
      label: 'Rejected',
      value: (
        <ShareOpens part={rejected} whole={done.length} show="rejected" label="rejected requests" />
      ),
      note: rate(rejected, done.length, doneBefore.filter(wasRejected).length),
    },
  ]
  // One or two requests on their way make no charts: the sentence and the counts say it all.
  const early =
    totals.finished === 0 && steps.every((row) => row.step.form || row.step.passes === 0)
  return (
    <>
      <div className={css.lead}>
        <p className={css.finding} data-finding="">
          {waitLine(data)}
        </p>
        {late.length === 0 ? null : (
          <p className={css.second} data-late-line="">
            {late.join(' ')}
          </p>
        )}
        {gap === 'part' && first !== undefined ? (
          <p className={css.quiet}>
            {`The first request is from ${periodWords({ from: first, to: first + DAY }, now)}, so the period before is not complete.`}
          </p>
        ) : gap === 'none' ? (
          <p className={css.quiet}>There are no requests in the period before to compare with.</p>
        ) : null}
      </div>
      {data.now.partial ? (
        <Banner
          status="info"
          title="These figures cover only requests that you can open"
          description="That is the requests that you submitted or work on, not all of this form."
        />
      ) : null}
      <Figures figures={early ? figures.slice(0, 2) : figures} />
      {early ? null : (
        <>
          <StepTimes steps={steps} />
          <StepTable steps={steps} />
          <PartTable steps={steps} />
          <Weeks data={data} period={period} />
          <Durations data={data} chosen={chosen} done={done} />
          <Outcomes steps={steps} />
          <Versions data={data} chosen={chosen} />
          <OpenWork people={peopleOf(data)} />
        </>
      )}
      {data.cut ? (
        <p className={css.quiet}>
          {`The shares, the times of single requests and the lists cover the newest ${MOST_REQUESTS.toLocaleString()} requests.`}
        </p>
      ) : null}
      <Shown data={data} chosen={chosen} done={done} />
    </>
  )
}

function ShareOpens(props: {
  readonly part: number
  readonly whole: number
  readonly show: string
  readonly label: string
}): ReactNode {
  const share = shareOf(props.part, props.whole)
  const [search] = useSearch()
  if (share === undefined || props.part === 0) {
    return share === undefined ? (
      <Opens count={props.part} show={props.show} label={props.label} />
    ) : (
      <span className={css.zero}>0%</span>
    )
  }
  const query = new URLSearchParams(search)
  query.set('show', props.show)
  return (
    <Link
      type="inherit"
      href={`?${query}`}
      aria-label={`${percent(share)}, ${props.part} ${props.label}`}
    >
      {percent(share)}
    </Link>
  )
}

/* ---- Where the time goes ------------------------------------------------------ */

const few = (row: StepRow): ReactNode =>
  row.step.time.count === 0 ? (
    'Nothing finished'
  ) : (
    <span title={fewWords(row.step.time)}>Too few for a median</span>
  )

function StepTimes({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
  const shown = steps.filter((row) => !row.step.form)
  const most = Math.max(0, ...shown.map((row) => row.step.time.medianMs ?? 0))
  return (
    <ChartFrame
      title="Time by step"
      note="Median time at each step, in the order of the route"
      name="steps"
      table={{
        columns: ['Step', 'Median time', 'Waiting', 'In review', 'Slowest tenth', 'Period before'],
        rows: shown.map((row) => [
          row.label,
          ...(
            [
              row.step.time.medianMs,
              row.step.waiting.medianMs,
              row.step.working.medianMs,
              row.step.time.slowestTenthMs,
              row.before?.time.medianMs,
            ] as const
          ).map((ms) => (ms === undefined ? '–' : duration(ms))),
        ]),
      }}
    >
      <Bars
        most={most * 1.02}
        times
        tones={[
          { tone: 'accent', label: 'Waiting, nobody has claimed it' },
          { tone: 'neutral', label: 'In review' },
        ]}
        bars={shown.map((row) => {
          const { time, waiting, working } = row.step
          const both = (waiting.medianMs ?? 0) + (working.medianMs ?? 0)
          const part = both === 0 ? 1 : (waiting.medianMs ?? 0) / both
          const ms = time.medianMs ?? 0
          return {
            key: row.step.key,
            label: <span title={row.label}>{row.label}</span>,
            parts: [
              { key: 'waiting', value: ms * part, tone: 'accent' as const },
              { key: 'working', value: ms * (1 - part), tone: 'neutral' as const },
            ],
            value: time.medianMs === undefined ? few(row) : duration(time.medianMs),
            ...(time.medianMs === undefined || row.before?.time.medianMs === undefined
              ? {}
              : {
                  note: timeChange(time.medianMs, row.before.time.medianMs),
                }),
          }
        })}
      />
    </ChartFrame>
  )
}

const number = (value: number): ReactNode => (
  <span className={value === 0 ? css.zero : 'tnum'}>{value.toLocaleString()}</span>
)

const STEP_COLUMNS: readonly NumberColumn<StepRow>[] = [
  {
    key: 'step',
    label: 'Step',
    text: true,
    by: (row) => row.step.index,
    cell: (row) => (
      <span title={row.label}>
        {row.label}
        {row.step.retired ? <span className={css.quiet}> (not in the newest version)</span> : null}
      </span>
    ),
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
    width: 72,
    by: (row) => row.step.open,
    cell: (row) => <OpenAt row={row} />,
  },
  {
    key: 'passes',
    label: 'Decided',
    width: 100,
    by: (row) => row.step.passes,
    cell: (row) => number(row.step.passes),
  },
  {
    key: 'late',
    label: 'After due',
    width: 110,
    by: (row) => row.step.late,
    cell: (row) => (row.timed ? number(row.step.late) : <Took ms={undefined} few="No due time" />),
  },
  {
    key: 'median',
    label: 'Median time',
    width: 128,
    by: (row) => row.step.time.medianMs,
    cell: (row) => <Took ms={row.step.time.medianMs} />,
  },
  {
    key: 'slowest',
    label: 'Slowest tenth',
    width: 138,
    by: (row) => row.step.time.slowestTenthMs,
    cell: (row) => <Took ms={row.step.time.slowestTenthMs} />,
  },
  {
    key: 'returned',
    label: 'Returned',
    width: 106,
    by: (row) => row.step.sentBack,
    cell: (row) => number(row.step.sentBack),
  },
  {
    key: 'takeovers',
    label: 'Taken over',
    width: 116,
    by: (row) => row.step.takeovers,
    cell: (row) => number(row.step.takeovers),
  },
]

function StepTable({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
  return (
    <section className={css.section} aria-label="Steps">
      <div className={css.sectionHead}>
        <h2>Steps</h2>
        <p className={css.quiet}>Overdue and Open count now, the other columns count the period</p>
      </div>
      <NumbersTable
        label="Steps"
        rows={steps.filter((row) => !row.step.form || row.step.passes + row.step.open > 0)}
        rowKey={(row) => row.id}
        columns={STEP_COLUMNS}
        phoneFirst="late"
      />
    </section>
  )
}

const PART_COLUMNS: readonly NumberColumn<PartRow>[] = [
  {
    key: 'part',
    label: 'Part',
    text: true,
    by: (row) => row.label,
    cell: (row) => <span title={row.label}>{row.label}</span>,
  },
  {
    key: 'overdue',
    label: 'Overdue',
    width: 100,
    by: (row) => row.part.overdue,
    cell: (row) => number(row.part.overdue),
  },
  {
    key: 'open',
    label: 'Open',
    width: 72,
    by: (row) => row.part.open,
    cell: (row) => number(row.part.open),
  },
  {
    key: 'passes',
    label: 'Decided',
    width: 100,
    by: (row) => row.part.passes,
    cell: (row) => number(row.part.passes),
  },
  {
    key: 'late',
    label: 'After due',
    width: 110,
    by: (row) => row.part.late,
    cell: (row) =>
      row.part.timed ? number(row.part.late) : <Took ms={undefined} few="No due time" />,
  },
  {
    key: 'median',
    label: 'Median time',
    width: 128,
    by: (row) => row.part.time.medianMs,
    cell: (row) => <Took ms={row.part.time.medianMs} />,
  },
  {
    key: 'slowest',
    label: 'Slowest tenth',
    width: 138,
    by: (row) => row.part.time.slowestTenthMs,
    cell: (row) => <Took ms={row.part.time.slowestTenthMs} />,
  },
]

/** The parts that decide side by side (WF-6): which one the step waits for. */
function PartTable({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
  const rows = partRows(steps)
  if (rows.length === 0) return null
  const lines = steps.flatMap(({ label, step }) => {
    const said = slowestPart(step.parts)
    return said === undefined ? [] : [`${label}: ${said}.`]
  })
  return (
    <section className={css.section} aria-label="Parts" data-report-parts="">
      <div className={css.sectionHead}>
        <h2>Parts</h2>
        <p className={css.quiet}>
          {lines.length === 0
            ? 'The parts of a step decide at the same time. The step waits for the last one'
            : lines.join(' ')}
        </p>
      </div>
      <NumbersTable
        label="Parts"
        rows={rows}
        rowKey={(row) => row.id}
        columns={PART_COLUMNS}
        phoneFirst="median"
      />
    </section>
  )
}

/* ---- Volume --------------------------------------------------------------------- */

function Weeks(props: { readonly data: OneForm; readonly period: Chosen['period'] }): ReactNode {
  const { weeks } = props.data.now
  if (weeks.length < 2) return null
  return (
    <ChartFrame
      title="Submitted and finished"
      note="Requests per week, Monday to Sunday"
      name="weeks"
      table={{
        columns: ['Week of', 'Submitted', 'Finished', 'Withdrawn or cancelled'],
        rows: weeks.map((week) => [
          weekLabel(week, dateLocale()),
          week.started,
          week.finished,
          week.ended,
        ]),
      }}
    >
      <LineChart
        label="Requests submitted and finished, by week"
        ticks={weeks.map((week) => weekLabel(week, dateLocale()))}
        names={weeks.map((week) => `Week of ${weekLabel(week, dateLocale())}`)}
        lastIsPart={(weeks.at(-1)?.from ?? 0) + 7 * DAY > props.period.to}
        lines={[
          { label: 'Submitted', values: weeks.map((week) => week.started) },
          { label: 'Finished', values: weeks.map((week) => week.finished), strong: true },
        ]}
      />
    </ChartFrame>
  )
}

/* ---- How long it takes ------------------------------------------------------------ */

const edge = (ms: number): string => (ms === 0 ? '0' : duration(ms))

function Durations(props: {
  readonly data: OneForm
  readonly chosen: Chosen
  readonly done: readonly Submission[]
}): ReactNode {
  const { data, chosen, done } = props
  const [, change] = useSearch()
  const now = useNow()
  if (done.length === 0) return null
  if (data.now.totals.endToEnd.medianMs === undefined) {
    return (
      <section className={css.section} aria-label="Time to finish">
        <h2>Time to finish</h2>
        <p className={css.second} data-few="">
          {`${count(done.length, 'request')} finished in this period: ${done.map((row) => duration(tookMs(row))).join(', ')}. Too few for a median.`}
        </p>
      </section>
    )
  }
  const bins = binsOf(done)
  const whole = bins.at(-1)?.to ?? 1
  const medianMs = medianOf(done.map(tookMs)) ?? 0
  // The picture starts with the first request, not with months that have none.
  const period = { from: data.now.from, to: chosen.period.to }
  const place = (at: number): number => (at - period.from) / (period.to - period.from)
  const inOrder = [...done].sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0))
  const dots: readonly Dot[] = inOrder.map((row) => ({
    key: row.id,
    x: place(row.doneAt ?? 0),
    ms: tookMs(row),
    title: `${row.number} ${row.subject}`,
    detail: `${duration(tookMs(row))}, finished ${dateWords(row.doneAt ?? 0, now)}`,
  }))
  const months = monthMedians(done, period)
  const monthName = (at: number): string =>
    new Date(at).toLocaleDateString(dateLocale(), { month: 'short', timeZone: 'UTC' })
  return (
    <div className={css.pair}>
      <ChartFrame
        title="Time to finish"
        note="Finished requests, from submitting to the last decision"
        name="durations"
        table={{
          columns: ['Time', 'Requests'],
          rows: bins.map((bin) => [`${edge(bin.from)} to ${edge(bin.to)}`, bin.rows.length]),
        }}
      >
        <Histogram
          label="Finished requests by time to finish"
          unit="request"
          columns={bins.map((bin) => ({
            edge: edge(bin.from),
            name: `${edge(bin.from)} to ${edge(bin.to)}`,
            count: bin.rows.length,
          }))}
          lastEdge={edge(whole)}
          mark={{ at: medianMs / whole, label: `Median ${duration(medianMs)}` }}
          onOpen={(index) => {
            if ((bins[index]?.rows.length ?? 0) > 0) change({ show: `took:${index}` })
          }}
        />
      </ChartFrame>
      <ChartFrame
        title="Trend"
        note="Each dot is a finished request, each line the median of a month with five or more"
        name="trend"
        table={{
          columns: ['Month', 'Finished', 'Median time'],
          rows: months.map((month) => [
            monthName(month.from),
            month.count,
            month.medianMs === undefined ? 'Too few' : duration(month.medianMs),
          ]),
        }}
      >
        <DotChart
          label="Finished requests by the day they finished and the time they took"
          dots={dots}
          levels={months.map((month) => ({
            from: place(month.from),
            to: place(month.to),
            name: monthName(month.from),
            label: month.medianMs === undefined ? '' : duration(month.medianMs),
            ...(month.medianMs === undefined ? {} : { ms: month.medianMs }),
          }))}
          onOpen={(index) => {
            const row = inOrder[index]
            if (row !== undefined) navigate(to.request(row.number))
          }}
        />
      </ChartFrame>
    </div>
  )
}

const dateWords = (at: number, now: number): string => periodWords({ from: at, to: at + DAY }, now)

/* ---- What people decided ------------------------------------------------------------ */

const toneOf = (outcome: string): BarTone =>
  refuses(outcome) ? 'error' : returns(outcome) ? 'warning' : 'quiet'

function Outcomes({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
  const shown = steps.filter((row) => row.step.outcomes.length > 0)
  if (shown.length === 0) return null
  const all = (step: PerformanceStep): number =>
    step.outcomes.reduce((sum, entry) => sum + entry.count, 0)
  const ranks: readonly BarTone[] = ['quiet', 'warning', 'error']
  return (
    <ChartFrame
      title="Decisions by step"
      note="Share of the decisions at each step over the period"
      name="outcomes"
      table={{
        columns: ['Step', 'Decisions', 'By outcome'],
        rows: shown.map((row) => [row.label, all(row.step), outcomesLine(row.step)]),
      }}
    >
      <Bars
        wide
        tones={[
          { tone: 'quiet', label: 'Goes on' },
          { tone: 'warning', label: 'Returned for changes' },
          { tone: 'error', label: 'Rejected' },
        ]}
        bars={shown.map((row) => ({
          key: row.step.key,
          label: <span title={row.label}>{row.label}</span>,
          parts: [...row.step.outcomes]
            .map(
              (entry): BarPart => ({
                key: entry.outcome,
                value: entry.count,
                tone: toneOf(entry.outcome),
              })
            )
            .sort((a, b) => ranks.indexOf(a.tone) - ranks.indexOf(b.tone)),
          value: row.step.outcomes
            .map((entry) => `${outcomeWord(entry.outcome)} ${entry.count}`)
            .join(', '),
        }))}
      />
    </ChartFrame>
  )
}

/* ---- Versions --------------------------------------------------------------------------- */

interface VersionRow {
  readonly version: number
  readonly submitted: number
  readonly finished: number
  readonly medianMs: number | undefined
  readonly slowestMs: number | undefined
  readonly returned: number | undefined
  readonly rejected: number | undefined
}

function Versions(props: { readonly data: OneForm; readonly chosen: Chosen }): ReactNode {
  const { data, chosen } = props
  const [search] = useSearch()
  // With one version chosen the page has the requests of that one only.
  if (data.versions.length < 2 || search.get('version') !== null) return null
  const rows = data.versions.map((entry): VersionRow => {
    const done = finishedIn(
      data.rows.filter((row) => row.version === entry.version),
      chosen.period
    )
    const { totals } = entry.read
    return {
      version: entry.version,
      submitted: totals.started,
      finished: totals.finished,
      medianMs: totals.endToEnd.medianMs,
      slowestMs: totals.endToEnd.slowestTenthMs,
      returned: shareOf(done.filter(wasReturned).length, done.length),
      rejected: shareOf(done.filter(wasRejected).length, done.length),
    }
  })
  const [newest, older] = rows
  const share = (value: number | undefined): ReactNode =>
    value === undefined ? <Took ms={undefined} few="Too few to say" /> : percent(value)
  const only = (version: number): string => {
    const query = new URLSearchParams(search)
    query.set('version', String(version))
    return `?${query}`
  }
  return (
    <section className={css.section} aria-label="Versions">
      <div className={css.sectionHead}>
        <h2>Versions</h2>
        <p className={css.quiet} data-versions-line="">
          {newest?.medianMs === undefined || older?.medianMs === undefined
            ? 'Too few requests to compare the times of the last two versions'
            : `A request on version ${newest.version} takes ${versionChange(newest.medianMs, older.medianMs)} version ${older.version}`}
        </p>
      </div>
      <NumbersTable
        label="Versions"
        rows={rows}
        rowKey={(row) => String(row.version)}
        phoneFirst="median"
        columns={[
          {
            key: 'version',
            label: 'Version',
            text: true,
            by: (row) => row.version,
            cell: (row) => <Link href={only(row.version)}>{`Version ${row.version}`}</Link>,
          },
          {
            key: 'submitted',
            label: 'Submitted',
            width: 120,
            by: (row) => row.submitted,
            cell: (row) => number(row.submitted),
          },
          {
            key: 'finished',
            label: 'Finished',
            width: 120,
            by: (row) => row.finished,
            cell: (row) => number(row.finished),
          },
          {
            key: 'median',
            label: 'Median time',
            width: 130,
            by: (row) => row.medianMs,
            cell: (row) => <Took ms={row.medianMs} />,
          },
          {
            key: 'slowest',
            label: 'Slowest tenth',
            width: 130,
            by: (row) => row.slowestMs,
            cell: (row) => <Took ms={row.slowestMs} />,
          },
          {
            key: 'returned',
            label: 'Returned',
            width: 110,
            by: (row) => row.returned,
            cell: (row) => share(row.returned),
          },
          {
            key: 'rejected',
            label: 'Rejected',
            width: 110,
            by: (row) => row.rejected,
            cell: (row) => share(row.rejected),
          },
        ]}
      />
    </section>
  )
}

const versionChange = (now: number, before: number): string => {
  const words = timeChange(now, before)
  return words.startsWith('the same') ? 'as long as on' : words.replace('before', 'on')
}

/* ---- The requests behind a number ----------------------------------------------------------- */

function Shown(props: {
  readonly data: OneForm
  readonly chosen: Chosen
  readonly done: readonly Submission[]
}): ReactNode {
  const { data, chosen, done } = props
  const [search] = useSearch()
  const now = useNow()
  const [kind = '', of = ''] = (search.get('show') ?? '').split(':')
  if (kind === 'person') return <PersonSheet id={of} people={peopleOf(data)} form={data.slug} />
  const bin = kind === 'took' ? binsOf(done)[Number(of)] : undefined
  const lists: Readonly<Record<string, readonly [string, readonly Submission[]]>> = {
    submitted: ['Submitted', submittedIn(data.rows, chosen.period)],
    finished: ['Finished', done],
    returned: ['Returned for changes', done.filter(wasReturned)],
    rejected: ['Rejected', done.filter(wasRejected)],
    ...(bin === undefined
      ? {}
      : { took: [`Finished in ${edge(bin.from)} to ${edge(bin.to)}`, bin.rows] as const }),
  }
  const list = lists[kind]
  if (list === undefined) return null
  return (
    <Behind
      title={list[0]}
      about={`${data.title}, ${periodWords(chosen.period, now)}`}
      rows={list[1]}
    />
  )
}

const peopleOf = (data: OneForm): readonly WorkRow[] =>
  data.now.people.map((person) => ({
    id: person.id,
    name: person.displayName,
    claimed: person.holds,
    unclaimed: person.mayTake,
  }))
