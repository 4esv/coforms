// What an action on several requests can do, said before it runs. It reads the
// rows and the forms that the server sent; the server still decides each
// request on its own (A9, I2), and its answer is what counts.

import type { RequestRow } from '../../data/requests.js'
import { waitingParts } from '../../lib/parts.js'
import { amount, count } from '../../lib/words.js'
import { isOpen, waitsFor } from './columns.js'

export type ActKind = 'claim' | 'release' | 'approve' | 'remind' | 'reassign' | 'cancel'

/** Why a request is left out; the words are after a number. */
export type Reason =
  | 'closed'
  | 'not-mine'
  | 'claimed'
  | 'not-held'
  | 'no-approval'
  | 'needs-answer'
  | 'two-parts'
  | 'no-right'

const WORDS: Readonly<Record<Reason, (many: boolean) => string>> = {
  closed: (many) => (many ? 'are closed' : 'is closed'),
  'not-mine': (many) => (many ? 'are not assigned to you' : 'is not assigned to you'),
  claimed: (many) => (many ? 'are claimed already' : 'is claimed already'),
  'not-held': (many) => (many ? 'are not claimed by you' : 'is not claimed by you'),
  'no-approval': (many) =>
    many
      ? 'ask for another decision than an approval'
      : 'asks for another decision than an approval',
  'needs-answer': (many) => (many ? 'need answers first' : 'needs an answer first'),
  'two-parts': (many) =>
    many ? 'wait for you in two parts, so open them' : 'waits for you in two parts, so open it',
  'no-right': (many) => (many ? 'are not yours to change' : 'is not yours to change'),
}

export interface Plan {
  readonly can: readonly RequestRow[]
  readonly left: readonly { readonly row: RequestRow; readonly reason: Reason }[]
}

/** What the step of a request asks for, from the published form. */
export interface StepAsk {
  readonly approves: boolean
  /** It has a field that must be filled in to go on. */
  readonly answers: boolean
}

export interface PlanContext {
  readonly me: string
  readonly can: (scope: string, form: string) => boolean
  /** Undefined while the form is not read: then the server says it. */
  readonly ask: (row: RequestRow) => StepAsk | undefined
}

const isIn = (part: NonNullable<RequestRow['parts']>[number], person: string): boolean =>
  part.assignees.some(({ id }) => id === person)

function reasonFor(kind: ActKind, row: RequestRow, context: PlanContext): Reason | undefined {
  const { me, can, ask } = context
  if (!isOpen(row)) return 'closed'
  switch (kind) {
    case 'claim':
      if (row.holder !== undefined) return 'claimed'
      return waitsFor(row, me) ? undefined : 'not-mine'
    case 'release':
      return row.holder?.id === me ? undefined : 'not-held'
    case 'approve': {
      if (!waitsFor(row, me)) return 'not-mine'
      const step = ask(row)
      if (step?.approves === false) return 'no-approval'
      // One approval is for one part, and the server does not choose it (WF-6).
      if (waitingParts(row.parts).filter((part) => isIn(part, me)).length > 1) return 'two-parts'
      return step?.answers === true ? 'needs-answer' : undefined
    }
    case 'remind':
      return row.starter.id === me || can('task.reassign', row.flowSlug) ? undefined : 'no-right'
    case 'reassign':
      return can('task.reassign', row.flowSlug) ? undefined : 'no-right'
    case 'cancel':
      return can('instance.cancel', row.flowSlug) ? undefined : 'no-right'
  }
}

export function planOf(kind: ActKind, rows: readonly RequestRow[], context: PlanContext): Plan {
  const can: RequestRow[] = []
  const left: { row: RequestRow; reason: Reason }[] = []
  for (const row of rows) {
    const reason = reasonFor(kind, row, context)
    if (reason === undefined) can.push(row)
    else left.push({ row, reason })
  }
  return { can, left }
}

const DONE: Readonly<Record<ActKind, string>> = {
  claim: 'claimed',
  release: 'released',
  approve: 'approved',
  remind: 'reminded',
  reassign: 'reassigned',
  cancel: 'cancelled',
}
export const doneWord = (kind: ActKind): string => DONE[kind]

/** "2 of 4 can be approved. 1 is closed, 1 is not assigned to you." Nothing when all can. */
export function planWords(kind: ActKind, plan: Plan): string | undefined {
  if (plan.left.length === 0) return undefined
  const counts = new Map<Reason, number>()
  for (const { reason } of plan.left) counts.set(reason, (counts.get(reason) ?? 0) + 1)
  const parts = [...counts].map(([reason, many]) => `${many} ${WORDS[reason](many > 1)}`)
  const all = plan.can.length + plan.left.length
  const [first] = plan.left
  if (all === 1 && first !== undefined) return `The request ${WORDS[first.reason](false)}.`
  const who = kind === 'remind' ? 'can be sent a reminder' : `can be ${DONE[kind]}`
  return `${plan.can.length} of ${all} ${who}. ${parts.join(', ')}.`
}

/** "$84,120.00 in all, 2 requests without an amount": what one approval of several is worth. */
export function sumWords(rows: readonly RequestRow[]): string | undefined {
  const amounts = rows.flatMap((row) => row.amount ?? [])
  const [first] = amounts
  // Two currencies have no sum, and one amount stands beside its request already.
  if (first === undefined || amounts.length < 2) return undefined
  if (amounts.some(({ currency }) => currency !== first.currency)) return undefined
  const sum = amounts.reduce((total, { value }) => total + value, 0)
  const without = rows.length - amounts.length
  return `${amount(sum, first.currency)} in all${without === 0 ? '' : `, ${count(without, 'request')} without an amount`}`
}

/** The headline of what happened: "2 approved, 1 not approved". */
export const resultWords = (kind: ActKind, stood: number, refused: number): string =>
  stood === 0
    ? `${count(refused, 'request')} ${refused === 1 ? 'was' : 'were'} not ${DONE[kind]}`
    : `${stood} ${DONE[kind]}, ${refused} not ${DONE[kind]}`

interface Field {
  readonly key?: string
  readonly required?: boolean
  readonly control?: string
}
interface Step {
  readonly key: string
  readonly outcomes?: readonly string[]
  readonly editable?: readonly string[]
  readonly sections?: readonly { readonly fields?: readonly Field[] }[]
}

/** What one step of a published form asks for. */
export function askOf(definition: unknown, key: string | undefined): StepAsk | undefined {
  const steps = (definition as { readonly steps?: readonly Step[] } | undefined)?.steps
  const step = steps?.find((entry) => entry.key === key)
  if (step === undefined) return undefined
  const editable = new Set(step.editable ?? [])
  const fields = (step.sections ?? []).flatMap((section) => section.fields ?? [])
  return {
    approves: (step.outcomes ?? []).includes('approve'),
    answers: fields.some((field) => field.required === true && editable.has(field.key ?? '')),
  }
}
