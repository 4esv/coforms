// The requests of one form by step (SCREENS.md 3.1): a column for each step in
// its order, then what ended this week. A request moves by a decision only, so
// nothing here is dragged.

import { Link } from '@astryxdesign/core/Link'
import { Selector } from '@astryxdesign/core/Selector'
import { type ReactNode, useState } from 'react'
import type { BoardStep } from '../../../client/client.js'
import type { RequestRow } from '../../data/requests.js'
import {
  BOARD_ROWS,
  type RequestFilter,
  useFormBoard,
  useStepRequests,
} from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { count, duration, humanize, statusOf } from '../../lib/words.js'
import { EmptyState, ErrorState, TextSkeleton } from '../../ui/page.js'
import { Due, StatusText, When } from '../../ui/status.js'
import { usePhone } from '../../ui/table.js'
import { FEWEST } from '../reports/report.js'
import css from './board.module.css'
import { Assignees } from './columns.js'

const ENDED = 'ended'

/**
 * How long the step usually takes, over every request that left it: the filters
 * of the page narrow the cards and not this. Few times make no median here
 * either, as in the reports.
 */
function StepTime({ step }: { readonly step: BoardStep }): ReactNode {
  const { medianMs, passes } = step
  return medianMs === undefined || passes < FEWEST ? (
    <p className={css.time} title={`Requests left this step ${count(passes, 'time')}`}>
      Too few for a median
    </p>
  ) : (
    <p className={css.time} title={`Over the ${passes} times that a request left this step`}>
      Median time <span className="tnum">{duration(medianMs)}</span>
    </p>
  )
}

export function Board(props: {
  readonly filter: RequestFilter
  /** The steps of the form with their names. */
  readonly steps: readonly { readonly value: string; readonly label: string }[]
  /** Show the requests of one step in the table. */
  readonly onStep: (step: string) => void
}): ReactNode {
  const { filter } = props
  const phone = usePhone()
  const board = useFormBoard(filter.form)
  const steps = (board.data?.steps ?? []).filter(
    (step) => !step.form && !(step.retired && step.waiting === 0)
  )
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  if (board.problem !== undefined && board.data === undefined) {
    return (
      <ErrorState problem={board.problem} what="The board" onRetry={() => void board.reload()} />
    )
  }
  if (board.data === undefined) {
    return (
      <div className={css.board} aria-busy="true">
        {[0, 1, 2, 3].map((each) => (
          <div key={each} className={css.column}>
            <TextSkeleton lines={6} />
          </div>
        ))}
      </div>
    )
  }
  const names = new Map(props.steps.map((step) => [step.value, step.label]))
  const nameOf = (step: string): string => names.get(step) ?? humanize(step)
  const column = (step: BoardStep | undefined): ReactNode => (
    <StepColumn
      key={step?.key ?? ENDED}
      filter={filter}
      step={step?.key}
      time={step === undefined ? null : <StepTime step={step} />}
      name={step === undefined ? 'Completed in the last 7 days' : nameOf(step.key)}
      hidesHead={phone}
      onStep={props.onStep}
    />
  )
  if (phone) {
    const first = steps.find((step) => step.waiting > 0)?.key ?? steps[0]?.key ?? ENDED
    const now = chosen ?? first
    return (
      <div className={css.phone}>
        <div className={css.phoneStep}>
          <Selector
            label="Step"
            isLabelHidden
            value={now}
            onChange={(value) => value !== null && setChosen(value)}
            options={[
              ...steps.map((step) => ({
                value: step.key,
                label: `${nameOf(step.key)} (${step.waiting})`,
              })),
              { value: ENDED, label: 'Completed in the last 7 days' },
            ]}
          />
        </div>
        {column(steps.find((step) => step.key === now))}
      </div>
    )
  }
  return (
    <section className={css.board} aria-label="Requests by step" data-board={filter.form}>
      {steps.map((step) => column(step))}
      {column(undefined)}
    </section>
  )
}

function StepColumn(props: {
  readonly filter: RequestFilter
  readonly step: string | undefined
  readonly time: ReactNode
  readonly name: string
  readonly hidesHead: boolean
  readonly onStep: (step: string) => void
}): ReactNode {
  const { step, name } = props
  const list = useStepRequests(props.filter, step)
  const rows = (list.data?.items ?? []) as readonly RequestRow[]
  const total = list.data?.total ?? 0
  const late = step === undefined ? 0 : (list.data?.counts.overdue ?? 0)
  return (
    <section className={css.column} aria-label={name} data-board-step={step ?? ENDED}>
      {props.hidesHead ? (
        props.time
      ) : (
        <header className={css.head}>
          <div className={css.title}>
            <h2 className="truncate" title={name}>
              {name}
            </h2>
            <span className={css.count}>
              {list.data === undefined ? '' : total.toLocaleString()}
            </span>
            {late === 0 ? null : <span className={css.late}>{`${late} overdue`}</span>}
          </div>
          {props.time}
        </header>
      )}
      {list.problem !== undefined && list.data === undefined ? (
        <ErrorState problem={list.problem} what="This step" compact />
      ) : list.data === undefined ? (
        <div className={css.waiting}>
          <TextSkeleton lines={5} />
        </div>
      ) : rows.length === 0 ? (
        props.hidesHead ? (
          <EmptyState title="No requests at this step" compact />
        ) : (
          <p className={css.none}>No requests</p>
        )
      ) : (
        <ul className={css.cards}>
          {rows.map((row) => (
            <li key={row.id} className={css.card} data-row={row.id}>
              <Link href={to.request(row.id)} color="inherit" className={css.subject}>
                {row.subject}
              </Link>
              <span className={css.who}>
                <span className="tnum">{row.number}</span>
                {step === undefined ? (
                  <StatusText status={statusOf(row)} />
                ) : (
                  <Assignees row={row} />
                )}
              </span>
              <span className={css.when}>
                {step === undefined ? (
                  <When at={row.doneAt} />
                ) : row.dueAt === undefined ? (
                  <span className={css.quiet}>No due date</span>
                ) : (
                  <Due at={row.dueAt} />
                )}
              </span>
            </li>
          ))}
          {total > BOARD_ROWS && step !== undefined ? (
            <li className={css.rest}>
              <button type="button" onClick={() => props.onStep(step)}>
                {`Show all ${count(total, 'request')} in the table`}
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  )
}
