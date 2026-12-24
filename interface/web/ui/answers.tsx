// Answers to read, never disabled controls: a label and the value in the words
// of the reader's locale (FM-3). A short answer takes one cell of two columns;
// a long text, a table, a file or a signature takes the row.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import type { Control, JsonValue } from '../../app/form.js'
import { usePeople } from '../lib/session.js'
import { humanize, moneyValue } from '../lib/words.js'
import css from './answers.module.css'
import { FileIcon } from './icons.js'
import { SignatureView } from './signature.js'
import { Person } from './status.js'

const blank = (value: JsonValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

/** A stored value in words, for a cell, a tooltip or a CSV-like place. */
export function answerWords(value: JsonValue | undefined, control?: Control): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number')
    return control === 'money' ? moneyValue(value) : value.toLocaleString()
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
  /** The names that the read carries. */
  readonly names?: Readonly<Record<string, string>> | undefined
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
      return (
        <span className={css.file}>
          <Icon icon={FileIcon} size="sm" color="secondary" />
          {answerWords(value, control)}
        </span>
      )
    case 'signature':
      return <SignatureView value={value} names={names} />
    case 'repeating':
      return <Rows value={value} />
    default:
      return <span className="tnum">{answerWords(value, control)}</span>
  }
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

/** The rows of a repeating section, with a total under a column of amounts. */
function Rows({ value }: { readonly value: JsonValue | undefined }): ReactNode {
  const rows = (Array.isArray(value) ? value : []).filter(
    (row): row is Readonly<Record<string, JsonValue>> =>
      typeof row === 'object' && row !== null && !Array.isArray(row)
  )
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  if (rows.length === 0) return <span>{answerWords(value)}</span>
  const numeric = (column: string): boolean => rows.every((row) => typeof row[column] === 'number')
  return (
    <div className={css.rows}>
      <table>
        {columns.length === 1 ? null : (
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" data-number={numeric(column) ? '' : undefined}>
                  {humanize(column)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity but its place
            <tr key={index}>
              {columns.map((column) => (
                <td key={column} data-number={numeric(column) ? '' : undefined}>
                  {answerWords(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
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
              <dt>{answer.label}</dt>
              <dd>
                <AnswerValue control={answer.control} value={answer.value} names={props.names} />
                {answer.end}
              </dd>
            </div>
          )
        })}
    </dl>
  )
}
