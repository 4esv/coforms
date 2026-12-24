// Reports across forms (SCREENS.md 3.8), for a manager once a week: what is late
// now and where, whether the times are kept, which steps are slow, and how much
// is open with whom. It never ranks people by speed (VT-9).

import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useMemo, useState } from 'react'
import { weekLabel } from '../../../app/performance.js'
import type { Submission } from '../../../client/client.js'
import { MOST_REQUESTS, type Overview, useOpenOf, useOverview } from '../../data/reports.js'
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
import {
  Behind,
  type Figure,
  Figures,
  Opens,
  PeriodFilter,
  ReportSkeleton,
  saveFile,
  Took,
} from './parts.js'
import {
  type Chosen,
  countChange,
  csvOf,
  dayText,
  finishedIn,
  firstRequest,
  hoursOf,
  lateNowLine,
  lateShare,
  medianOf,
  noCompare,
  percent,
  periodOf,
  periodWords,
  type StepRow,
  shareChange,
  shareOf,
  stepRows,
  submittedIn,
  timeChange,
  tookMs,
  wasRejected,
  wasReturned,
  weeksOf,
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
          actions={
            data === undefined || data.forms.length === 0 ? null : (
              <Button
                label="Export CSV"
                size="sm"
                icon={<Icon icon={DownloadIcon} size="sm" />}
                data-export=""
                onClick={() =>
                  saveFile(
                    `reports ${dayText(chosen.period.from)} to ${dayText(chosen.period.to - 1)}.csv`,
                    overviewCsv(data, chosen)
                  )
                }
              />
            )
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
            variant="ghost"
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
  readonly returned: number | undefined
  readonly rejected: number | undefined
  readonly open: number
  readonly overdue: number
}

const formRows = (data: Overview, chosen: Chosen): readonly FormRow[] =>
  data.forms.map((form) => {
    const steps = stepRows(form)
    const done = finishedIn(
      data.rows.filter((row) => row.flowSlug === form.slug),
      chosen.period
    )
    const late = lateShare(steps)
    return {
      slug: form.slug,
      title: form.title,
      submitted: form.now.totals.started,
      finished: form.now.totals.finished,
      medianMs: form.now.totals.endToEnd.medianMs,
      slowestMs: form.now.totals.endToEnd.slowestTenthMs,
      onTime: late === undefined ? undefined : 1 - late,
      returned: shareOf(done.filter(wasReturned).length, done.length),
      rejected: shareOf(done.filter(wasRejected).length, done.length),
      open: form.now.totals.open,
      overdue: steps.reduce((sum, row) => sum + row.step.overdue, 0),
    }
  })

function Report(props: {
  readonly data: Overview
  readonly chosen: Chosen
  readonly now: number
}): ReactNode {
  const { data, chosen, now } = props
  const { period, before } = chosen
  const { forms, rows } = data
  const steps = useMemo(() => forms.flatMap(stepRows), [forms])
  const table = useMemo(() => formRows(data, chosen), [data, chosen])
  const weeks = useMemo(() => weeksOf(forms), [forms])
  if (forms.length === 0) {
    return (
      <EmptyState
        title="No requests to report on"
        description="Reports count the requests that you may open: the ones you submitted or work on, and all of a form that you own."
        action={<Button label="Go to Requests" href={to.requests()} />}
      />
    )
  }
  const sum = (of: 'started' | 'finished' | 'open', when: 'now' | 'before' = 'now'): number =>
    forms.reduce((total, form) => total + form[when].totals[of], 0)
  const overdue = steps.reduce((total, row) => total + row.step.overdue, 0)
  const done = finishedIn(rows, period)
  const doneBefore = finishedIn(rows, before)
  const medianMs = data.cut ? undefined : medianOf(done.map(tookMs))
  const medianBefore = data.cut ? undefined : medianOf(doneBefore.map(tookMs))
  const first = firstRequest(forms, before)
  const gap = noCompare(before, first)
  const against = (words: string): string | undefined => (gap === 'none' ? undefined : words)
  const late = lateShare(steps)
  const lateBefore = lateShare(
    steps.flatMap((row) => (row.before === undefined ? [] : [{ ...row, step: row.before }]))
  )
  const partial = forms.filter((form) => form.now.partial)
  const figures: readonly Figure[] = [
    {
      key: 'overdue',
      label: 'Overdue now',
      value: (
        <Opens
          count={overdue}
          href={to.requests({ status: 'overdue' })}
          label="overdue requests"
          late
        />
      ),
      note: `of ${count(sum('open'), 'open request')}`,
    },
    {
      key: 'submitted',
      label: 'Submitted',
      value: <Opens count={sum('started')} show="submitted" label="requests submitted" />,
      note: against(countChange(sum('started'), sum('started', 'before'))),
    },
    {
      key: 'finished',
      label: 'Finished',
      value: <Opens count={sum('finished')} show="finished" label="requests finished" />,
      note: against(countChange(sum('finished'), sum('finished', 'before'))),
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
      value: late === undefined ? <Took ms={undefined} few="Too few steps" /> : percent(1 - late),
      note:
        late === undefined || lateBefore === undefined
          ? undefined
          : against(shareChange(1 - late, 1 - lateBefore)),
    },
  ]
  return (
    <>
      <div className={css.lead}>
        <p className={css.finding} data-finding="">
          {lateNowLine(steps)}
        </p>
        {gap === 'part' && first !== undefined ? (
          <p className={css.quiet}>
            {`The first request is from ${periodWords({ from: first, to: first + 86_400_000 }, now)}, so the period before is not complete.`}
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
                  .filter((form) => !form.now.partial)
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
          <p className={css.quiet}>Shares are of the requests that finished in the period</p>
        </div>
        <NumbersTable
          label="By form"
          rows={table}
          rowKey={(row) => row.slug}
          columns={FORM_COLUMNS}
          phoneFirst="overdue"
          sort={{ key: 'overdue', descending: true }}
        />
        {data.more === 0 ? null : (
          <p className={css.quiet}>{`${count(data.more, 'more form')} not shown.`}</p>
        )}
      </section>
      <SlowSteps steps={steps} />
      <OpenWork data={data} />
      {data.cut ? (
        <p className={css.quiet}>
          {`The shares and the lists cover the newest ${MOST_REQUESTS.toLocaleString()} requests.`}
        </p>
      ) : null}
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
    cell: (row) => share(row.returned),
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

function LateNow({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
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

export const OverdueAt = ({ row }: { readonly row: StepRow }): ReactNode => (
  <Opens
    count={row.step.overdue}
    href={to.requests({ form: row.slug, step: row.step.key, status: 'overdue' })}
    label={`requests overdue at ${row.label}`}
    late
  />
)
export const OpenAt = ({ row }: { readonly row: StepRow }): ReactNode => (
  <Opens
    count={row.step.open}
    href={to.requests({ form: row.slug, step: row.step.key, status: 'waiting' })}
    label={`requests open at ${row.label}`}
  />
)

const SLOWEST = 8

function SlowSteps({ steps }: { readonly steps: readonly StepRow[] }): ReactNode {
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
              cell: (row) => row.label,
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
              label: 'Of it waiting',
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

interface WorkRow {
  readonly id: string
  readonly name: string
  readonly holds: number
  readonly mayTake: number
  readonly forms: number
}

/** Who has how much open now, the most first. It knows no speed (VT-9). */
export function workRows(forms: Overview['forms']): readonly WorkRow[] {
  const people = new Map<string, { name: string; holds: number; mayTake: number; forms: number }>()
  for (const person of forms.flatMap((form) => form.now.people)) {
    const held = people.get(person.id) ?? {
      name: person.displayName,
      holds: 0,
      mayTake: 0,
      forms: 0,
    }
    held.holds += person.holds
    held.mayTake += person.mayTake
    held.forms += 1
    people.set(person.id, held)
  }
  return [...people]
    .map(([id, held]) => ({ id, ...held }))
    .sort(
      (a, b) =>
        b.holds + b.mayTake - (a.holds + a.mayTake) ||
        b.holds - a.holds ||
        a.name.localeCompare(b.name)
    )
}

/** How many people show at first. */
const FIRST = 10

export function OpenWork({ data }: { readonly data: Pick<Overview, 'forms'> }): ReactNode {
  const rows = useMemo(() => workRows(data.forms), [data.forms])
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const several = data.forms.length > 1
  const shown = all ? rows : rows.slice(0, FIRST)
  return (
    <section className={css.section} aria-label="Open work">
      <div className={css.sectionHead}>
        <h2>Open work now</h2>
        <p className={css.quiet}>This shows how much is open with each person, not how they work</p>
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
                count={row.holds + row.mayTake}
                show={`person:${row.id}`}
                label={`open requests with ${row.name}`}
              />
            ),
          },
          {
            key: 'holds',
            label: 'Claimed',
            width: 110,
            cell: (row) => <span className="tnum">{row.holds}</span>,
          },
          {
            key: 'mayTake',
            label: 'Unclaimed',
            width: 110,
            cell: (row) => <span className="tnum">{row.mayTake}</span>,
          },
          ...(several
            ? [
                {
                  key: 'forms',
                  label: 'Forms',
                  width: 92,
                  cell: (row: WorkRow) => <span className="tnum">{row.forms}</span>,
                },
              ]
            : []),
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
function Shown(props: { readonly data: Overview; readonly chosen: Chosen }): ReactNode {
  const { data, chosen } = props
  const [search] = useSearch()
  const now = useNow()
  const [kind = '', of = ''] = (search.get('show') ?? '').split(':')
  if (kind === 'person') return <PersonSheet id={of} forms={data.forms} />
  const form = data.forms.find((entry) => entry.slug === of)
  const rows = data.rows.filter((row) => of === '' || row.flowSlug === of)
  const lists: Readonly<Record<string, readonly Submission[]>> = {
    submitted: submittedIn(rows, chosen.period),
    finished: finishedIn(rows, chosen.period),
  }
  const list = lists[kind]
  if (list === undefined) return null
  return (
    <Behind
      title={humanize(kind)}
      about={`${form === undefined ? 'All forms' : form.title}, ${periodWords(chosen.period, now)}`}
      rows={list}
    />
  )
}

export function PersonSheet(props: {
  readonly id: string
  readonly forms: Overview['forms']
}): ReactNode {
  const only = props.forms.length === 1 ? props.forms[0]?.slug : undefined
  const read = useOpenOf(props.id, only)
  const name = workRows(props.forms).find((row) => row.id === props.id)?.name
  return (
    <Behind
      title={name === undefined ? 'Open work' : `Open with ${name}`}
      about="Assigned to them, or free for them to claim"
      rows={read.data}
    />
  )
}

function overviewCsv(data: Overview, chosen: Chosen): string {
  const { period } = chosen
  const span = [dayText(period.from), dayText(period.to - 1)]
  return csvOf([
    [
      'form',
      'from',
      'to',
      'submitted',
      'finished',
      'median_hours',
      'slowest_tenth_hours',
      'steps_on_time_share',
      'returned_share',
      'rejected_share',
      'open_now',
      'overdue_now',
    ],
    ...formRows(data, chosen).map((row) => [
      row.title,
      ...span,
      row.submitted,
      row.finished,
      hoursOf(row.medianMs),
      hoursOf(row.slowestMs),
      two(row.onTime),
      two(row.returned),
      two(row.rejected),
      row.open,
      row.overdue,
    ]),
  ])
}
const two = (value: number | undefined): number | undefined =>
  value === undefined ? undefined : Math.round(value * 1000) / 1000
