// Answers to read, never disabled controls: a label and the value in the words
// of the reader's locale (FM-3). A short answer takes one cell of two columns;
// a long text, a table, a file or a signature takes the row.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { Control, JsonValue } from '../../app/form.js'
import { usePeople } from '../lib/session.js'
import { amount, humanize } from '../lib/words.js'
import css from './answers.module.css'
import { fileOf, sizeWords, useFiles } from './form/files.js'
import {
  columnsOf,
  filledRows,
  labelledColumns,
  rowsOf,
  totalIsStated,
  totalsOf,
} from './form/rows.js'
import { FileIcon } from './icons.js'
import { SignatureView } from './signature.js'
import { Person } from './status.js'

const blank = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** A stored value in words, for a cell, a tooltip or a CSV-like place. */
export function answerWords(
  value: JsonValue | undefined,
  control?: Control,
  currency?: string
): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number')
    return control === 'money' ? amount(value, currency) : value.toLocaleString()
  if (typeof value === 'string') return control === 'yes-no' ? humanize(value) : value
  if (Array.isArray(value)) return value.map((entry) => answerWords(entry as JsonValue)).join(', ')
  // A file with a content (FM-1): its name says it.
  if ('sha256' in value && typeof value.name === 'string') return value.name
  return Object.values(value)
    .map((entry) => answerWords(entry as JsonValue))
    .join(', ')
}

/** A stored day as people write it. */
function dayWords(value: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (day === null) return value
  return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toLocaleDateString(
    undefined,
    {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }
  )
}

/** One answer. */
export function AnswerValue(props: {
  readonly control: Control
  readonly value: JsonValue | undefined
  /** The key of the question, where a stored file can be opened. */
  readonly field?: string | undefined
  /** The currency of an amount, when the form names one. */
  readonly currency?: string | undefined
  /** The label of the question: it lists the columns of a table in their order. */
  readonly label?: string | undefined
  /** The names that the read carries. */
  readonly names?: Readonly<Record<string, string>> | undefined
  /** Another answer of the same part says the total of these rows. */
  readonly totalStated?: boolean
}): ReactNode {
  const { control, value, names } = props
  const { nameOf } = usePeople()
  if (blank(value)) return <span className={css.blank}>Not answered</span>
  switch (control) {
    case 'long-text':
      return <LongText text={String(value)} />
    case 'date':
      return <span>{dayWords(String(value))}</span>
    case 'email':
      return <Link href={`mailto:${encodeURI(String(value))}`}>{String(value)}</Link>
    case 'phone':
      return <Link href={`tel:${String(value).replace(/[^\d+]/g, '')}`}>{String(value)}</Link>
    case 'user':
      return <Person id={String(value)} name={nameOf(String(value), names)} />
    case 'file':
      return <FileAnswer value={value} field={props.field} />
    case 'signature':
      return <SignatureView value={value} names={names} />
    case 'repeating':
      return (
        <Rows
          value={value}
          label={props.label ?? ''}
          currency={props.currency}
          totalStated={props.totalStated === true}
        />
      )
    default:
      return <span className="tnum">{answerWords(value, control, props.currency)}</span>
  }
}

/** A file: its name, which opens it where the server holds the content, and its size. */
function FileAnswer(props: {
  readonly value: JsonValue | undefined
  readonly field: string | undefined
}): ReactNode {
  const files = useFiles()
  const file = fileOf(props.value)
  if (file === undefined) return <span className={css.blank}>Not answered</span>
  return (
    <span className={css.file}>
      <Icon icon={FileIcon} size="sm" color="secondary" />
      {files === undefined || !file.stored || props.field === undefined ? (
        file.name
      ) : (
        <Link href={files.url(props.field)} target="_blank" rel="noopener">
          {file.name}
        </Link>
      )}
      {file.size === undefined ? null : <span className={css.blank}>{sizeWords(file.size)}</span>}
    </span>
  )
}

/** Six lines, and the rest when somebody asks. */
function LongText({ text }: { readonly text: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  const box = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (element !== null) setCut(element.scrollHeight > element.clientHeight + 2)
  }, [])
  return (
    <span className={css.long}>
      <p ref={box} data-open={open ? '' : undefined}>
        {text}
      </p>
      {cut ? (
        <span>
          <Button
            size="sm"
            variant="ghost"
            label={open ? 'Show less' : 'Show more'}
            onClick={() => setOpen(!open)}
          />
        </span>
      ) : null}
    </span>
  )
}

/** The rows of a repeating section, with the amount of each and a total under a column of amounts. */
function Rows(props: {
  readonly value: JsonValue | undefined
  readonly label: string
  readonly currency: string | undefined
  readonly totalStated: boolean
}): ReactNode {
  const { value, label, currency } = props
  const rows = filledRows(rowsOf(value))
  const columns = columnsOf({ key: '', label }, rows)
  const totals = totalsOf(columns, rows)
  if (rows.length === 0) return <span className={css.blank}>Not answered</span>
  const last = columns.length + (totals?.amounts === undefined ? 0 : 1)
  return (
    <div className={css.rows}>
      <table>
        {columns.length === 1 ? null : (
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  data-number={column.kind === 'text' ? undefined : ''}
                >
                  {column.label}
                </th>
              ))}
              {totals?.amounts === undefined ? null : (
                <th scope="col" data-number="">
                  Amount
                </th>
              )}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity but its place
            <tr key={index}>
              {columns.map((column) => (
                <td key={column.key} data-number={column.kind === 'text' ? undefined : ''}>
                  {answerWords(
                    row[column.key],
                    column.kind === 'money' ? 'money' : undefined,
                    currency
                  )}
                </td>
              ))}
              {totals?.amounts === undefined ? null : (
                <td data-number="">{amount(totals.amounts[index] ?? 0, currency)}</td>
              )}
            </tr>
          ))}
        </tbody>
        {totals === undefined || rows.length < 2 || props.totalStated ? null : (
          <tfoot>
            <tr>
              <th scope="row" colSpan={last - 1}>
                Total of the rows
              </th>
              <td data-number="">{amount(totals.total, currency)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

const WIDE: ReadonlySet<Control> = new Set(['long-text', 'repeating', 'signature', 'multi-select'])

export interface AnswerEntry {
  readonly key: string
  readonly label: string
  readonly control: Control
  readonly value: JsonValue | undefined
  readonly currency?: string | undefined
  /** The title over it says the same, so the label is for a screen reader only. */
  readonly titled?: boolean
  /** After the value: a comment count, "Changed". */
  readonly end?: ReactNode
}

/** The answers of one part of a form. */
export function Answers(props: {
  readonly answers: readonly AnswerEntry[]
  readonly names?: Readonly<Record<string, string>> | undefined
}): ReactNode {
  return (
    <dl className={css.answers}>
      {props.answers
        .filter((answer) => answer.control !== 'static')
        .map((answer) => {
          const wide =
            WIDE.has(answer.control) ||
            (typeof answer.value === 'string' && answer.value.length > 60)
          return (
            <div
              key={answer.key}
              className={css.answer}
              data-wide={wide && !blank(answer.value) ? '' : undefined}
              data-field-row={answer.key}
            >
              <dt className={answer.titled === true ? 'sr-only' : undefined}>
                {answer.control === 'repeating' ? labelledColumns(answer).title : answer.label}
              </dt>
              <dd>
                <AnswerValue
                  control={answer.control}
                  value={answer.value}
                  label={answer.label}
                  field={answer.key}
                  currency={answer.currency}
                  names={props.names}
                  totalStated={
                    answer.control === 'repeating' &&
                    totalIsStated(answer, answer.value, props.answers)
                  }
                />
                {answer.end}
              </dd>
            </div>
          )
        })}
    </dl>
  )
}
