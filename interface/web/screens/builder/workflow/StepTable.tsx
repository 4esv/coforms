// WF-1, WF-2: the workflow in rows, for people who prefer them, for a screen
// reader and for a phone. It says what the diagram says.

import type { ReactNode } from 'react'
import { stepName } from '../../../../app/builder/edits.js'
import type { BuilderModel } from '../../../../app/builder/model.js'
import { type DataColumn, DataTable, proportional, useTableSettings } from '../../../ui/table.js'
import {
  decisionWords,
  escalationWords,
  type LabelledFields,
  outcomesOf,
  type PartFacts,
  partFacts,
  skipWords,
  type TargetWords,
  timeWords,
  wayWords,
  whoWords,
} from './facts.js'
import type { Problem } from './problems.js'
import css from './workflow.module.css'

interface StepRow {
  readonly key: string
  readonly index: number
  readonly name: string
  readonly who: string
  readonly rule: string
  readonly parts: readonly PartFacts[]
  readonly outcomes: readonly { readonly label: string; readonly to: string }[]
  readonly due: string
  readonly late: string | undefined
  readonly skip: string
  readonly problem: Problem | undefined
}

/** "Procurement, 2 approvals, not needed when Total is at most 5,000". */
const partLine = (part: PartFacts): string =>
  [part.who, part.rule, part.skip === undefined ? '' : `not needed when ${part.skip}`]
    .filter((words) => words !== '')
    .join(', ')

export function StepTable(props: {
  readonly model: BuilderModel
  readonly fields: LabelledFields
  readonly words: TargetWords
  readonly problems: readonly Problem[]
  readonly selected: string
  readonly href: (key: string) => string
  readonly onSelect: (key: string) => void
}): ReactNode {
  const { model, fields, words } = props
  const rows = model.steps.map(
    (step, index): StepRow => ({
      key: step.key,
      index,
      name: stepName(step),
      who: whoWords(step, index, words),
      rule: index === 0 ? '' : decisionWords(step),
      parts: partFacts(step, words, fields),
      outcomes:
        index === 0
          ? [
              {
                label: 'Submit',
                to: model.steps[1] === undefined ? 'Completed' : stepName(model.steps[1]),
              },
            ]
          : outcomesOf(model, index).map((entry) => ({
              label: entry.label,
              to: wayWords(model, entry.way),
            })),
      due: timeWords(step) ?? '',
      late: escalationWords(step, words),
      skip: skipWords(step, fields) ?? '',
      problem: props.problems.find((entry) => entry.place === `step:${step.key}`),
    })
  )
  const quiet = (text: string, none: string): ReactNode =>
    text === '' ? <span className={css.quiet}>{none}</span> : text
  const columns: readonly DataColumn<StepRow>[] = [
    {
      key: 'step',
      label: 'Step',
      locked: true,
      width: proportional(1.3, { minWidth: 150 }),
      cell: (row) => (
        <a
          className={css.stepLink}
          href={props.href(row.key)}
          data-step-row={row.key}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return
            event.preventDefault()
            props.onSelect(row.key)
          }}
        >
          <span className={css.stepNumber}>{row.index + 1}</span>
          {row.name}
        </a>
      ),
    },
    {
      key: 'who',
      label: 'Assigned to',
      width: proportional(1.4, { minWidth: 150 }),
      cell: (row) => (
        <span className={css.lines}>
          {row.parts.length === 0 ? <span>{row.who}</span> : null}
          {row.parts.map((part) => (
            <span key={part.key} data-part={part.key}>
              {part.name}: <span className={css.quiet}>{partLine(part)}</span>
            </span>
          ))}
          {row.rule === '' ? null : <span className={css.quiet}>{row.rule}</span>}
        </span>
      ),
    },
    {
      key: 'outcomes',
      label: 'Outcomes',
      width: proportional(2, { minWidth: 220 }),
      cell: (row) => (
        <ul className={css.ways}>
          {row.outcomes.map((entry) => (
            <li key={entry.label}>
              {entry.label}: <span className={css.quiet}>{entry.to}</span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'due',
      label: 'Time',
      width: proportional(1.3, { minWidth: 140 }),
      cell: (row) => (
        <span className={css.lines}>
          <span>{quiet(row.due, 'No due time')}</span>
          {row.late === undefined ? null : <span className={css.quiet}>{row.late}</span>}
        </span>
      ),
    },
    {
      key: 'skip',
      label: 'Skipped when',
      width: proportional(1.4, { minWidth: 150 }),
      cell: (row) => quiet(row.skip, 'Never'),
    },
  ]
  const settings = useTableSettings('workflow', columns)
  return (
    <div className={css.table} data-workflow-table="">
      <DataTable
        label="Steps of the workflow"
        rows={rows}
        rowKey={(row) => row.key}
        rowLabel={(row) => row.name}
        columns={columns}
        settings={settings}
        href={(row) => props.href(row.key)}
        empty={null}
        previewed={props.selected}
        onPreview={(row) => row !== undefined && props.onSelect(row.key)}
        page={1}
        size={200}
        total={rows.length}
        onPage={() => undefined}
        phone={(row) => ({
          title: `${row.index + 1}. ${row.name}`,
          detail: (
            <span className={css.phoneRow}>
              {row.parts.length === 0 ? (
                <span>{row.who}</span>
              ) : (
                row.parts.map((part) => (
                  <span key={part.key}>{`${part.name}: ${partLine(part)}`}</span>
                ))
              )}
              {row.outcomes.map((entry) => (
                <span key={entry.label}>
                  {entry.label}: {entry.to}
                </span>
              ))}
              {row.due === '' ? null : <span>{row.due}</span>}
              {row.skip === '' ? null : <span>Skipped when {row.skip}</span>}
            </span>
          ),
        })}
      />
    </div>
  )
}
