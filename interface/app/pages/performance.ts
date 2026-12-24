// VT-9, A4, A9: how a form performs over time, the third tab of its
// submissions. It says the finding in a sentence, then shows one submission's
// way through the steps as a bar, then the weeks. Every picture has its
// numbers in a table at the end of the page. It measures the form: a person
// shows only with the tasks open with them now.
//
// pages/submissions.ts loads, follows and refreshes; this module draws.

import {
  exportFlowUrl,
  type FlowPerformance,
  type PerformanceStep,
  type PerformanceTimes,
} from '../../client/client.js'
import {
  countScale,
  findingLine,
  firstDay,
  PERIODS,
  periodFacts,
  type Shown,
  segmentsOf,
  span,
  spans,
  splitLine,
  stepFacts,
  timeLine,
  timeTicks,
  weekLabel,
} from '../performance.js'
import { stepName } from '../submissions.js'
import { avatar, empty, h, linkButton, ply } from '../ui.js'

export interface PerformanceView {
  readonly element: HTMLElement
  /** The numbers as a file, for the head of the page. */
  readonly file: HTMLElement
  /** Draw the numbers, and keep what the reader opened or focused. */
  readonly paint: (read: FlowPerformance, now: number) => void
}

/** The page below its heading. `choose` is called when the reader picks a period or a version. */
export function performanceView(options: {
  readonly slug: string
  readonly shown: () => Shown
  readonly choose: (next: Shown) => void
}): PerformanceView {
  const { slug, shown, choose } = options
  const period = h(
    'select',
    { aria: { label: 'Period' }, dataset: { perfPeriod: '' } },
    PERIODS.map((entry) => h('option', { value: entry.key }, entry.label))
  )
  period.value = shown().period
  period.addEventListener('change', () => {
    const next = PERIODS.find((entry) => entry.key === period.value)
    if (next !== undefined) choose({ ...shown(), period: next.key })
  })
  const version = h('select', { aria: { label: 'Version' }, dataset: { perfVersion: '' } })
  version.addEventListener('change', () => {
    const { version: _before, ...rest } = shown()
    choose(version.value === '' ? rest : { ...rest, version: Number(version.value) })
  })
  const file = h(
    'a',
    { class: 'btn btn-quiet sub-file', download: '', hidden: true, dataset: { perfExport: '' } },
    'Export CSV'
  )
  const tools = h(
    'form',
    { class: 'perf-tools', onSubmit: (event) => event.preventDefault() },
    period,
    version
  )
  const main = h('div', { class: 'perf-main' })
  const numbers = h('div', { class: 'perf-numbers' })
  const table = h(
    'details',
    { class: 'perf-table', dataset: { perfNumbers: '' } },
    h('summary', null, 'Show the numbers'),
    numbers
  )
  const element = h('div', { class: 'perf' }, tools, main, table)

  return {
    element,
    file,
    paint: (read, now) => {
      const chosen = shown()
      version.replaceChildren(
        h('option', { value: '' }, 'Every version'),
        ...read.versions.map((entry) =>
          h('option', { value: String(entry.version) }, `Version ${entry.version}`)
        )
      )
      version.value = chosen.version === undefined ? '' : String(chosen.version)
      version.hidden = read.versions.length < 2 && chosen.version === undefined
      file.href = exportFlowUrl(slug, firstDay(chosen.period, now), undefined, chosen.version)
      const { totals } = read
      const nothing =
        totals.started + totals.finished + totals.withdrawn + totals.cancelled + totals.open ===
          0 && read.steps.every((step) => step.passes === 0)
      table.hidden = nothing
      file.hidden = nothing
      if (nothing) {
        main.replaceChildren(nothingYet(slug, read))
        return
      }
      main.replaceChildren(
        h(
          'p',
          { class: 'perf-finding', dataset: { perfFinding: '' } },
          // A number stays on the line of its unit.
          findingLine(read).replace(/(\d) (?=\w)/g, '$1\u00a0')
        ),
        h(
          'p',
          { class: 'board-totals' },
          periodFacts(read).map((fact) =>
            h('span', null, h('b', null, fact.value), ` ${fact.label}`)
          )
        ),
        ...(read.partial
          ? [
              h(
                'p',
                { class: 'muted small', dataset: { perfPartial: '' } },
                'This counts only the submissions that you may open.'
              ),
            ]
          : []),
        ...(read.steps.length < 2 ? [] : [route(read.steps)]),
        weeks(read),
        ...(read.people.length === 0 ? [] : [openWork(read)])
      )
      numbers.replaceChildren(stepTable(read.steps), weekTable(read))
    },
  }
}

function nothingYet(slug: string, read: FlowPerformance): HTMLElement {
  return read.versions.length === 0
    ? empty({
        title: 'Nothing was sent through this form yet',
        body: 'This page shows how long each step takes once submissions go through.',
        action: linkButton({ label: 'Fill it in', href: `/?flow=${encodeURIComponent(slug)}` }),
        dataset: { subEmpty: 'none' },
      })
    : empty({
        title: 'Nothing happened in this period',
        body: 'Choose a longer one, or another version.',
        dataset: { subEmpty: 'filtered' },
      })
}

/* ---- Where the time goes ------------------------------------------------ */

function route(steps: readonly PerformanceStep[]): HTMLElement {
  const segments = segmentsOf(steps)
  const total = segments.reduce((sum, segment) => sum + segment.ms, 0)
  const rows = steps.filter((step) => !step.form || step.passes > 0)
  return h(
    'section',
    { class: 'perf-section', aria: { labelledby: 'perf-route' } },
    h('h2', { id: 'perf-route' }, 'Where the time goes'),
    total === 0
      ? null
      : h(
          'div',
          { class: 'perf-route' },
          h(
            'div',
            {
              class: 'perf-bar',
              role: 'img',
              aria: {
                label: `A typical pass through each step: ${segments
                  .map((segment) => `${stepName(segment.key)} ${span(segment.ms)}`)
                  .join(', ')}`,
              },
              dataset: { perfBar: '' },
            },
            segments.map((segment) => {
              const waits = h('i', { class: 'perf-waits' })
              const works = h('i', { class: 'perf-works' })
              waits.style.flexGrow = String(segment.waitingShare)
              works.style.flexGrow = String(1 - segment.waitingShare)
              const part = h(
                'span',
                {
                  class: `perf-part ${ply(segment.index - 1)}`,
                  title: `${stepName(segment.key)}: ${span(segment.ms)}`,
                  dataset: { perfStep: segment.key, few: segment.few ? '' : undefined },
                },
                waits,
                works,
                // The name shows only when all of it fits; the number stays.
                h(
                  'span',
                  { class: 'perf-name' },
                  h('b', null, segment.index),
                  h('span', null, stepName(segment.key))
                )
              )
              part.style.flexGrow = String(segment.ms / total)
              return part
            })
          ),
          h(
            'div',
            { class: 'perf-axis', aria: { hidden: 'true' } },
            timeTicks(total).map((tick) => {
              const mark = h('span', null, tick.label)
              mark.style.left = `${(tick.at / total) * 100}%`
              return mark
            })
          ),
          h(
            'p',
            { class: 'perf-key' },
            h('span', null, h('i', { class: 'perf-waits' }), 'waiting for someone'),
            h('span', null, h('i', { class: 'perf-works' }), 'being worked on'),
            segments.some((segment) => segment.few)
              ? h('span', null, h('i', { class: 'perf-few' }), 'too few to be typical')
              : null
          )
        ),
    h('ol', { class: 'perf-steps' }, rows.map(stepRow))
  )
}

function stepRow(step: PerformanceStep): HTMLElement {
  const split = splitLine(step)
  const most = Math.max(...step.outcomes.map((entry) => entry.count), 1)
  return h(
    'li',
    { class: `perf-step ${ply(step.index - 1)}`, dataset: { perfRow: step.key } },
    h(
      'div',
      { class: 'perf-times' },
      h(
        'h3',
        null,
        h('span', { class: 'perf-sheet', aria: { hidden: 'true' } }, step.index),
        step.form ? 'Back with the sender' : stepName(step.key),
        step.retired ? h('span', { class: 'muted small' }, ' not in the newest version') : null
      ),
      h('p', null, timeLine(step)),
      split === undefined ? null : h('p', { class: 'muted' }, split),
      step.passes + step.open === 0
        ? null
        : h('p', { class: 'muted small' }, stepFacts(step).join(', '))
    ),
    step.outcomes.length === 0
      ? null
      : h(
          'dl',
          { class: 'perf-outcomes', aria: { label: `What people chose at ${stepName(step.key)}` } },
          step.outcomes.map(({ outcome, count }) => {
            const bar = h('i', { aria: { hidden: 'true' } })
            bar.style.width = `${(count / most) * 100}%`
            return h(
              'div',
              { dataset: { perfOutcome: outcome } },
              h('dt', null, stepName(outcome)),
              h('dd', null, h('span', { class: 'perf-track' }, bar), h('b', null, count))
            )
          })
        )
  )
}

/** A week outside this year needs its year. */
function fullDay(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
}

/* ---- Week by week -------------------------------------------------------- */

function weeks(read: FlowPerformance): HTMLElement {
  const scale = countScale(
    Math.max(...read.weeks.flatMap((week) => [week.started, week.finished]), 0)
  )
  const top = scale[scale.length - 1] ?? 1
  // About six labels stay readable on a phone.
  const every = Math.max(1, Math.ceil(read.weeks.length / 6))
  const bar = (kind: string, count: number): HTMLElement => {
    const element = h('i', { class: kind })
    element.style.height = `${(count / top) * 100}%`
    return element
  }
  const columns = read.weeks.map((week, at) => {
    const label = weekLabel(week)
    const ended = week.ended === 0 ? '' : `, ${week.ended} withdrawn or cancelled`
    return h(
      'li',
      { title: `Week of ${label}: ${week.started} sent, ${week.finished} finished${ended}` },
      h(
        'span',
        { class: 'perf-pair' },
        bar('perf-sent', week.started),
        bar('perf-done', week.finished)
      ),
      h('span', { class: 'perf-week' }, at % every === 0 ? label : '')
    )
  })
  const plot = h('ol', { class: 'perf-columns', aria: { hidden: 'true' } }, columns)
  return h(
    'section',
    { class: 'perf-section', aria: { labelledby: 'perf-weeks' } },
    h('h2', { id: 'perf-weeks' }, 'Week by week'),
    h(
      'p',
      { class: 'perf-key' },
      h('span', null, h('i', { class: 'perf-sent' }), 'sent'),
      h('span', null, h('i', { class: 'perf-done' }), 'finished')
    ),
    h(
      'div',
      { class: 'perf-chart', dataset: { perfWeeks: String(read.weeks.length) } },
      h(
        'div',
        { class: 'perf-grid', aria: { hidden: 'true' } },
        scale.map((count) => {
          const line = h('span', null, count)
          line.style.bottom = `${(count / top) * 100}%`
          return line
        })
      ),
      plot
    )
  )
}

/* ---- Open now ------------------------------------------------------------ */

/** Who has how many open tasks, by name. It ranks nobody, and it knows no speed. */
function openWork(read: FlowPerformance): HTMLElement {
  return h(
    'section',
    { class: 'perf-section', aria: { labelledby: 'perf-open' } },
    h('h2', { id: 'perf-open' }, 'Open tasks now'),
    h(
      'ul',
      { class: 'perf-people' },
      read.people.map((person) =>
        h(
          'li',
          { dataset: { perfPerson: person.id } },
          avatar(person),
          h('span', null, person.displayName),
          h(
            'span',
            { class: 'muted' },
            [
              person.holds === 0 ? undefined : `${person.holds} open`,
              person.mayTake === 0 ? undefined : `${person.mayTake} waiting`,
            ]
              .filter((part) => part !== undefined)
              .join(', ')
          )
        )
      )
    )
  )
}

/* ---- The numbers ---------------------------------------------------------- */

function stepTable(steps: readonly PerformanceStep[]): HTMLElement {
  const typical = (times: PerformanceTimes): string =>
    times.medianMs === undefined ? spans(times.values ?? []) : span(times.medianMs)
  const slowest = (times: PerformanceTimes): string =>
    times.slowestTenthMs === undefined ? '' : span(times.slowestTenthMs)
  return tableOf(
    'Each step in this period',
    [
      'Step',
      'Passes',
      'Typical time',
      'Slowest tenth',
      'Waiting, typical',
      'Waiting, slowest tenth',
      'Worked on, typical',
      'Worked on, slowest tenth',
      'Sent back',
      'Taken over',
      'After due time',
      'Open now',
      'Overdue now',
      'Outcomes',
    ],
    steps
      .filter((step) => !step.form || step.passes > 0)
      .map((step) => [
        step.form ? 'Back with the sender' : stepName(step.key),
        step.passes,
        typical(step.time),
        slowest(step.time),
        step.form ? '' : typical(step.waiting),
        step.form ? '' : slowest(step.waiting),
        step.form ? '' : typical(step.working),
        step.form ? '' : slowest(step.working),
        step.sentBack,
        step.takeovers,
        step.late,
        step.open,
        step.overdue,
        step.outcomes.map((entry) => `${stepName(entry.outcome)} ${entry.count}`).join(', '),
      ])
  )
}

function weekTable(read: FlowPerformance): HTMLElement {
  return tableOf(
    'Each week, from Monday (UTC)',
    ['Week of', 'Sent', 'Finished', 'Withdrawn or cancelled'],
    read.weeks.map((week) => [fullDay(week.from), week.started, week.finished, week.ended])
  )
}

function tableOf(
  caption: string,
  head: readonly string[],
  rows: readonly (readonly (string | number)[])[]
): HTMLElement {
  return h(
    'div',
    // A scroller without a focusable part must take the focus itself.
    {
      class: 'perf-scroll',
      role: 'group',
      aria: { label: caption },
      attributes: { tabindex: '0' },
    },
    h(
      'table',
      null,
      h('caption', null, caption),
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          head.map((name) => h('th', { scope: 'col' }, name))
        )
      ),
      h(
        'tbody',
        null,
        rows.map(([first, ...rest]) =>
          h(
            'tr',
            null,
            h('th', { scope: 'row' }, first),
            rest.map((cell) => h('td', null, cell))
          )
        )
      )
    )
  )
}
