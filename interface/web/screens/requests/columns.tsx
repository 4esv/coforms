// The columns of the list of requests (SCREENS.md 3.1): what each shows, what a
// view shows at first, and the answers of a form when one form is chosen.

import { Icon } from '@astryxdesign/core/Icon'
import { Link } from '@astryxdesign/core/Link'
import type { ReactNode } from 'react'
import type { Control, JsonValue } from '../../../app/form.js'
import type { RequestRow, ViewKey } from '../../data/requests.js'
import { to } from '../../lib/addresses.js'
import { awayWords, forPerson } from '../../lib/away.js'
import { partsSentence, placeWords } from '../../lib/parts.js'
import { useSession } from '../../lib/session.js'
import { amount, commentWords, duration, exactTime, humanize, statusOf } from '../../lib/words.js'
import { answerWords } from '../../ui/answers.js'
import { CommentIcon } from '../../ui/icons.js'
import { Due, None, StatusText, useNow, When } from '../../ui/status.js'
import { type DataColumn, pixel, proportional } from '../../ui/table.js'
import css from './requests.module.css'

const OPEN = new Set(['waiting', 'in-progress'])
export const isOpen = (row: RequestRow): boolean => OPEN.has(row.state)

export const formOf = (row: RequestRow): string => row.flowTitle ?? humanize(row.flowSlug)

/** A step as its form names it; a form that names none has its key in words. */
export const stepWords = (step: { readonly key: string; readonly label?: string }): string =>
  step.label ?? humanize(step.key)
/** The open step of a request in words. */
export const stepOf = (row: RequestRow): string | undefined =>
  row.currentStep === undefined
    ? undefined
    : stepWords(row.steps.find((step) => step.key === row.currentStep) ?? { key: row.currentStep })

/** The open step with the parts that it waits for (WF-6): "Reviews: Legal and Registrar". */
export const placeOf = (row: RequestRow): string | undefined => {
  const step = stepOf(row)
  return step === undefined ? undefined : placeWords(step, row.parts)
}

/** Whether the open step waits for a person: they hold it, or they are one of those who may take it. */
export const waitsFor = (row: RequestRow, person: string): boolean =>
  isOpen(row) &&
  // The server says so of a task that the reader has in the place of somebody who is away (AS-8).
  (row.standsFor !== undefined ||
    (row.holder === undefined
      ? row.assignees.some((assignee) => assignee.id === person)
      : row.holder.id === person))

/** Who has the open step: the holder, the people who may take it, or nobody. The reader comes first. */
export function Assignees({ row }: { readonly row: RequestRow }): ReactNode {
  const { me } = useSession()
  const now = useNow()
  if (!isOpen(row)) return <None label="Nobody: the request is closed" />
  if (row.standsFor !== undefined) {
    const words = `You${forPerson(row.standsFor)}`
    return (
      <span className={css.several} title={words} data-stands-for="">
        <span className="truncate">{words}</span>
      </span>
    )
  }
  const [one] = row.holder === undefined ? row.assignees : [row.holder]
  if (one?.away !== undefined && (row.holder !== undefined || row.assigneeCount === 1)) {
    return (
      <span className={css.several} title={`${one.displayName}: ${awayWords(one.away, now)}`}>
        <span className="truncate">{one.id === me.id ? 'You' : one.displayName}</span>
        <span className={css.quiet} data-away="">
          away
        </span>
      </span>
    )
  }
  if (row.holder !== undefined) {
    const name = row.holder.id === me.id ? 'You' : row.holder.displayName
    return (
      <span className={css.several}>
        <span className="truncate">{name}</span>
      </span>
    )
  }
  // With parts, one can have nobody while people decide on the others (WF-6, I10).
  if ((row.unroutable && row.parts === undefined) || row.assigneeCount === 0)
    return <span className={css.error}>No assignee</span>
  const mine = waitsFor(row, me.id)
  const first = row.assignees[0]
  if (first === undefined) return <span>{`${row.assigneeCount} people`}</span>
  const others = row.assignees.filter((person) => person.id !== (mine ? me.id : first.id))
  return (
    <span
      className={css.several}
      title={
        row.assigneeCount > 1
          ? [mine ? 'You' : first.displayName, ...others.map((person) => person.displayName)].join(
              ', '
            )
          : undefined
      }
    >
      <span className="truncate">{mine ? 'You' : first.displayName}</span>
      {row.assigneeCount > 1 ? (
        <span className={css.quiet}>{`+${row.assigneeCount - 1}`}</span>
      ) : null}
    </span>
  )
}

/** Where a request stands: its state and, while it is open, the step that it waits at. */
export function Standing({ row }: { readonly row: RequestRow }): ReactNode {
  const step = isOpen(row) ? stepOf(row) : undefined
  const parts = partsSentence(row.parts)
  return (
    <span
      className={css.standing}
      title={
        step === undefined
          ? undefined
          : `Step ${row.stepIndex} of ${row.stepCount}: ${step}${parts === '' ? '' : `. ${parts}`}`
      }
    >
      <StatusText status={statusOf(row)} at={isOpen(row) ? placeOf(row) : undefined} />
    </span>
  )
}

function WaitingFor({ row }: { readonly row: RequestRow }): ReactNode {
  const now = useNow()
  return isOpen(row) && row.stepSince !== undefined ? (
    <span title={`Since ${exactTime(row.stepSince)}`}>{duration(now - row.stepSince)}</span>
  ) : (
    <None />
  )
}

/** A column that also knows its value as plain words, for a file. */
export interface RequestColumn extends DataColumn<RequestRow> {
  readonly text: (row: RequestRow) => string | number | undefined
}

const day = (at: number | undefined): string | undefined => {
  if (at === undefined) return undefined
  const date = new Date(at)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}

const COLUMNS: readonly RequestColumn[] = [
  {
    key: 'number',
    label: 'Number',
    width: pixel(88),
    locked: true,
    sort: 'number',
    cell: (row) => (
      <Link href={to.request(row.id)} data-request={row.id}>
        <span className="tnum">{row.number}</span>
      </Link>
    ),
    text: (row) => row.number,
  },
  {
    key: 'subject',
    label: 'Subject',
    width: proportional(1, { minWidth: 168 }),
    wants: 400,
    locked: true,
    sort: 'subject',
    cell: (row) => (
      <span className={css.subject}>
        <span className="truncate">
          <Link href={to.request(row.id)} color="inherit">
            {row.subject}
          </Link>
        </span>
        {row.comments === undefined ? null : (
          <span
            className={css.talk}
            title={commentWords(row)}
            data-comment-count={row.comments}
            data-new={row.newComments === undefined ? undefined : ''}
          >
            <Icon icon={CommentIcon} size="xsm" color="inherit" />
            <span aria-hidden="true">{row.comments}</span>
            <span className="sr-only">{commentWords(row)}</span>
          </span>
        )}
      </span>
    ),
    text: (row) => row.subject,
  },
  {
    key: 'form',
    label: 'Form',
    width: pixel(168),
    sort: 'form',
    leaves: 2,
    cell: (row) => <span className="truncate">{formOf(row)}</span>,
    text: formOf,
  },
  {
    key: 'status',
    label: 'Status',
    width: pixel(230),
    most: 320,
    sort: 'step',
    cell: (row) => <Standing row={row} />,
    text: (row) => statusOf(row).label,
  },
  {
    key: 'step',
    label: 'Step',
    width: pixel(152),
    hidden: true,
    leaves: 3,
    cell: (row) =>
      row.currentStep === undefined ? (
        <None label="No open step" />
      ) : (
        <span className="truncate">{placeOf(row)}</span>
      ),
    text: placeOf,
  },
  {
    key: 'assignee',
    label: 'Assignee',
    width: pixel(140),
    sort: 'assignee',
    leaves: 1,
    cell: (row) => <Assignees row={row} />,
    text: (row) =>
      isOpen(row)
        ? (row.holder?.displayName ??
          (row.assignees.map((person) => person.displayName).join('; ') || 'No assignee'))
        : undefined,
  },
  {
    key: 'amount',
    label: 'Amount',
    width: pixel(112),
    align: 'end',
    leaves: 2,
    cell: (row) =>
      row.amount === undefined ? (
        <None label="No amount" />
      ) : (
        <span className="tnum">{amount(row.amount.value, row.amount.currency)}</span>
      ),
    text: (row) => row.amount?.value,
  },
  {
    key: 'due',
    label: 'Due',
    width: pixel(140),
    sort: 'due',
    cell: (row) => (isOpen(row) ? <Due at={row.dueAt} /> : <None label="Closed" />),
    text: (row) => (isOpen(row) ? day(row.dueAt) : undefined),
  },
  {
    key: 'requester',
    label: 'Requester',
    width: pixel(128),
    sort: 'requester',
    leaves: 4,
    cell: (row) => <Requester row={row} />,
    text: (row) => row.starter.displayName,
  },
  {
    key: 'submitted',
    label: 'Submitted',
    width: pixel(100),
    sort: 'submitted',
    leaves: 5,
    cell: (row) => <When at={row.submittedAt} />,
    text: (row) => day(row.submittedAt),
  },
  {
    key: 'waiting',
    label: 'Waiting for',
    width: pixel(108),
    align: 'end',
    sort: 'age',
    leaves: 3,
    cell: (row) => <WaitingFor row={row} />,
    text: (row) =>
      isOpen(row) && row.stepSince !== undefined ? duration(Date.now() - row.stepSince) : undefined,
  },
  {
    key: 'returned',
    label: 'Returned',
    width: pixel(84),
    align: 'end',
    leaves: 5,
    cell: (row) => (row.revisions === 0 ? <None label="Not returned" /> : row.revisions),
    text: (row) => row.revisions,
  },
  {
    key: 'version',
    label: 'Form version',
    width: pixel(104),
    align: 'end',
    leaves: 5,
    cell: (row) => row.version,
    text: (row) => row.version,
  },
  {
    key: 'completed',
    label: 'Closed',
    width: pixel(80),
    leaves: 4,
    cell: (row) => <When at={row.doneAt} />,
    text: (row) => day(row.doneAt),
  },
  {
    key: 'updated',
    label: 'Updated',
    width: pixel(88),
    sort: 'updated',
    leaves: 3,
    cell: (row) => <When at={row.updatedAt} />,
    text: (row) => day(row.updatedAt),
  },
]

function Requester({ row }: { readonly row: RequestRow }): ReactNode {
  const { me } = useSession()
  return (
    <span className="truncate">{row.starter.id === me.id ? 'You' : row.starter.displayName}</span>
  )
}

/**
 * What a view shows at first: never a column that says the same in each of its
 * rows, as "You" under Assigned to me.
 */
const AT_FIRST: Readonly<Record<ViewKey, readonly string[]>> = {
  all: ['form', 'status', 'assignee', 'due', 'requester'],
  assigned: ['form', 'status', 'amount', 'due', 'requester', 'waiting'],
  mine: ['form', 'status', 'assignee', 'due'],
  overdue: ['form', 'status', 'assignee', 'due', 'requester'],
  'no-assignee': ['form', 'status', 'due', 'requester', 'waiting'],
  completed: ['form', 'status', 'requester', 'completed'],
}

export interface AnswerField {
  readonly key: string
  readonly label: string
  readonly control: Control
  /** Of an amount, when the form says it. */
  readonly currency?: string
}

const NOT_A_COLUMN: ReadonlySet<Control> = new Set([
  'static',
  'signature',
  'repeating',
  'long-text',
  'file',
])

interface Definition {
  readonly steps?: readonly {
    readonly sections?: readonly { readonly fields?: readonly Partial<AnswerField>[] }[]
  }[]
}

/** The answers of a form that can stand in a column, each once, at most as many as a read names. */
export function answerFields(definition: unknown): readonly AnswerField[] {
  const found = new Map<string, AnswerField>()
  for (const step of (definition as Definition | undefined)?.steps ?? []) {
    for (const field of (step.sections ?? []).flatMap((section) => section.fields ?? [])) {
      const { key, label, control, currency } = field
      if (key === undefined || control === undefined || NOT_A_COLUMN.has(control)) continue
      if (!found.has(key)) {
        found.set(key, {
          key,
          label: label ?? humanize(key),
          control,
          ...(currency === undefined ? {} : { currency }),
        })
      }
    }
  }
  return [...found.values()]
}

const nameIn = (value: unknown): string | undefined =>
  typeof value === 'object' && value !== null && 'displayName' in value
    ? String(value.displayName)
    : undefined

function answerColumn(field: AnswerField, first: boolean): RequestColumn {
  const { key, label, control } = field
  const numeric = control === 'number' || control === 'money'
  const words = (row: RequestRow): string => {
    const value = row.fields?.[key]
    if (typeof value === 'number' && field.currency !== undefined) {
      return value.toLocaleString(undefined, { style: 'currency', currency: field.currency })
    }
    return nameIn(value) ?? answerWords(value as JsonValue | undefined, control)
  }
  return {
    key: `field:${key}`,
    label,
    // The heading of an answer is its question, so its length counts too.
    width: pixel(Math.min(208, Math.max(numeric ? 112 : 152, label.length * 6.2 + 40))),
    align: numeric ? 'end' : 'start',
    sort: `field:${key}`,
    hidden: !first,
    leaves: 2,
    cell: (row) => (words(row) === '' ? <None label="Not answered" /> : <span>{words(row)}</span>),
    text: (row) => {
      const value = row.fields?.[key]
      return typeof value === 'number' ? value : words(row) || undefined
    },
  }
}

/** The columns of a view, with the answers of the chosen form before the dates. */
export function columnsOf(options: {
  readonly view: ViewKey
  readonly form: string
  readonly fields: readonly AnswerField[]
  /** The filters leave closed requests only: nobody has them and nothing is due. */
  readonly closed?: boolean
  /** What a saved view keeps, in its order. */
  readonly saved?: readonly string[] | undefined
}): readonly RequestColumn[] {
  const { view, form, fields, saved = [] } = options
  const first = new Set(AT_FIRST[options.closed === true ? 'completed' : view])
  const money = fields.find((field) => field.control === 'money')
  // A form names itself in the filter, and its own amounts are columns of their own.
  const base = COLUMNS.filter(
    ({ key }) => (form === '' || key !== 'form') && (money === undefined || key !== 'amount')
  ).map((column) =>
    column.locked === true ? column : { ...column, hidden: !first.has(column.key) }
  )
  const at = base.findIndex((column) => column.key === 'due')
  const all = [
    ...base.slice(0, at),
    ...fields.map((field) => answerColumn(field, field.key === money?.key)),
    ...base.slice(at),
  ]
  if (saved.length === 0) return all
  const place = (column: RequestColumn): number => {
    const index = saved.indexOf(column.key)
    return index === -1 ? saved.length : index
  }
  return all
    .map((column) => ({ ...column, hidden: !saved.includes(column.key) }))
    .sort((a, b) => Number(b.locked ?? false) - Number(a.locked ?? false) || place(a) - place(b))
}
