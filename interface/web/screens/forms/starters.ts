// The shapes that a new form starts from. Each is a whole definition that runs
// from the first step to the last, so the builder opens on something that works
// and the person changes it. Pure: the page draws the steps from the same
// definition that it sends, so the two cannot differ.

import { conditionWords, fieldWords, humanize, outcomeVerb } from '../../lib/words.js'

type Data = Readonly<Record<string, unknown>>
export type Definition = Record<string, unknown>
export type StarterKey = 'blank' | 'approval' | 'levels' | 'committee' | 'intake'

export interface StarterChoice {
  readonly key: StarterKey
  readonly label: string
  readonly description: string
}

export const STARTERS: readonly StarterChoice[] = [
  {
    key: 'blank',
    label: 'Blank form',
    description: 'One step with one question.',
  },
  {
    key: 'approval',
    label: 'Request with one approval',
    description: 'The manager of the requester approves, rejects or returns it.',
  },
  {
    key: 'levels',
    label: 'Multi-level approval by amount',
    description: 'A higher amount needs more approvals. Low amounts skip the upper levels.',
  },
  {
    key: 'committee',
    label: 'Committee decision',
    description: 'One person checks the proposal, then several people vote on it.',
  },
  {
    key: 'intake',
    label: 'Intake with triage',
    description: 'A team sorts what comes in, sets a priority and does the work.',
  },
]

export interface StarterOptions {
  /** The person who makes the form. A step that names nobody yet is theirs. */
  readonly me: string
  /** Above these amounts the second and the third level approve too. */
  readonly second: number
  readonly third: number
  /** The team that votes or does the work, by name; empty until there is one. */
  readonly team: string
}

const DAY = 24 * 60
const REJECTION = { reject: { end: 'rejected', comment: 'required' } }
const DECIDE = ['approve', 'reject', 'send_back']
const STARTER = [{ starter: 'starter' }]

const field = (control: string, key: string, label: string, more: Data = {}): Data => ({
  key,
  control,
  label,
  ...more,
})
const must = (control: string, key: string, label: string, options?: readonly string[]): Data =>
  field(control, key, label, { required: true, ...(options === undefined ? {} : { options }) })
const section = (key: string, ...fields: readonly Data[]): Data => ({ key, fields })
/** The answers of the request, to read at a later step. */
const shown = (sections: readonly Data[]): Data[] =>
  sections.map((one) => ({
    ...one,
    fields: (one.fields as readonly Data[]).map(({ required: _, ...rest }) => rest),
  }))
const keysOf = (...sections: readonly Data[]): string[] =>
  sections.flatMap((one) => (one.fields as readonly Data[]).map((entry) => String(entry.key)))

const first = (key: string, ...sections: readonly Data[]): Data => ({
  key,
  targets: STARTER,
  sections,
  editable: keysOf(...sections),
  outcomes: ['submit'],
})
const decision = (
  key: string,
  targets: readonly Data[],
  sections: readonly Data[],
  more: Data = {}
) => ({
  key,
  targets,
  sections: shown(sections),
  outcomes: DECIDE,
  transitions: REJECTION,
  reminderMinutes: 3 * DAY,
  deadlineMinutes: 5 * DAY,
  ...more,
})

/** The first draft of a form. */
export function definitionOf(key: StarterKey, options: StarterOptions): Definition {
  const mine = [{ user: options.me }]
  const team = options.team === '' ? mine : [{ team: options.team }]
  if (key === 'blank') {
    return {
      schemaVersion: 2,
      steps: [first('request', section('details', must('text', 'subject', 'Subject')))],
    }
  }
  if (key === 'approval') {
    const details = section(
      'details',
      must('text', 'subject', 'Subject'),
      must('long-text', 'reason', 'Reason'),
      field('date', 'needed_by', 'Needed by'),
      field('file', 'attachment', 'Attachment')
    )
    return {
      schemaVersion: 2,
      title: '{subject}',
      steps: [
        first('request', details),
        decision('manager_approval', [{ 'manager-of': 'starter' }], [details]),
      ],
    }
  }
  if (key === 'levels') {
    const details = section(
      'details',
      must('text', 'subject', 'Subject'),
      must('money', 'amount', 'Amount'),
      field('text', 'cost_center', 'Cost center')
    )
    const reason = section(
      'justification',
      must('long-text', 'reason', 'Justification'),
      field('file', 'attachment', 'Quotation or estimate')
    )
    const upTo = (amount: number): Data => ({ '<=': [{ var: 'amount' }, amount] })
    return {
      schemaVersion: 2,
      title: '{subject}',
      steps: [
        first('request', details, reason),
        decision('manager_approval', [{ 'manager-of': 'starter' }], [details, reason]),
        decision('finance_approval', mine, [details, reason], { skipWhen: upTo(options.second) }),
        decision('executive_approval', mine, [details, reason], {
          skipWhen: upTo(options.third),
          deadlineMinutes: 7 * DAY,
        }),
      ],
    }
  }
  if (key === 'committee') {
    const proposal = section(
      'proposal',
      must('text', 'subject', 'Title of the proposal'),
      must('long-text', 'summary', 'Summary'),
      field('date', 'decide_by', 'Decision needed by'),
      field('file', 'documents', 'Supporting document')
    )
    const check = section('check', field('long-text', 'check_note', 'Note for the committee'))
    return {
      schemaVersion: 2,
      title: '{subject}',
      steps: [
        first('proposal', proposal),
        {
          ...decision('completeness_check', mine, [proposal]),
          sections: [...shown([proposal]), check],
          editable: keysOf(check),
        },
        decision('committee_decision', team, [proposal, check], {
          completion: 'all',
          deadlineMinutes: 10 * DAY,
        }),
      ],
    }
  }
  const report = section(
    'details',
    must('text', 'subject', 'What is it about?'),
    must('select', 'category', 'Category', ['Problem', 'New work', 'Question', 'Other']),
    must('long-text', 'description', 'Description'),
    field('file', 'attachment', 'Picture or document')
  )
  const triage = section(
    'triage',
    must('radio', 'priority', 'Priority', ['High', 'Normal', 'Low']),
    field('long-text', 'triage_note', 'Note for the person who does the work')
  )
  const work = section('work', must('long-text', 'resolution', 'What was done'))
  return {
    schemaVersion: 2,
    title: '{subject}',
    steps: [
      first('request', report),
      {
        key: 'triage',
        targets: team,
        sections: [...shown([report]), triage],
        editable: keysOf(triage),
        outcomes: ['accept', 'reject', 'send_back'],
        transitions: REJECTION,
        takeover: 'always',
        reminderMinutes: DAY,
        deadlineMinutes: 2 * DAY,
      },
      {
        key: 'work',
        targets: team,
        sections: [...shown([report, triage]), work],
        editable: keysOf(work),
        outcomes: ['complete', 'send_back'],
        takeover: 'always',
        reminderMinutes: 3 * DAY,
        deadlineMinutes: 10 * DAY,
      },
    ],
  }
}

/** One step, as the page describes it before the form exists. */
export interface StepWords {
  readonly key: string
  readonly title: string
  readonly who: string
  /** "Only when Amount is over 5,000.00". */
  readonly condition: string | undefined
  readonly outcomes: readonly string[]
  readonly questions: readonly string[]
}

const isData = (value: unknown): value is Data =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): readonly Data[] =>
  Array.isArray(value) ? value.filter(isData) : []

const INVERSE: Readonly<Record<string, string>> = { '<=': '>', '<': '>=', '>': '<=', '>=': '<' }

/** When a step runs, from the condition that skips it. */
function runsWhen(skipWhen: unknown, words: ReturnType<typeof fieldWords>): string {
  if (isData(skipWhen)) {
    const [entry] = Object.entries(skipWhen)
    const inverse = entry === undefined ? undefined : INVERSE[entry[0]]
    if (entry !== undefined && inverse !== undefined) {
      return `Only when ${conditionWords({ [inverse]: entry[1] }, words)}`
    }
  }
  return `Skipped when ${conditionWords(skipWhen, words)}`
}

/** The steps of any definition: a starting point, or a file that somebody chose. */
export function stepsOf(definition: Data, nameOf: (target: Data) => string): readonly StepWords[] {
  const words = fieldWords(definition)
  return listOf(definition.steps).map((step, index) => {
    const targets = listOf(step.targets).map(nameOf)
    const fields = [
      ...listOf(step.fields),
      ...listOf(step.sections).flatMap((s) => listOf(s.fields)),
    ]
    const editable = new Set(Array.isArray(step.editable) ? step.editable.map(String) : [])
    const { completion } = step
    const many =
      completion === 'all'
        ? '. Everybody must approve.'
        : isData(completion)
          ? `. ${String(completion.count)} must approve.`
          : ''
    return {
      key: String(step.key ?? index),
      title: humanize(String(step.key ?? `Step ${index + 1}`)),
      who: `${targets.join(' or ')}${many}`,
      condition: step.skipWhen === undefined ? undefined : runsWhen(step.skipWhen, words),
      outcomes: (Array.isArray(step.outcomes) ? step.outcomes : ['submit']).map((outcome) =>
        outcomeVerb(String(outcome))
      ),
      questions: fields
        .filter((entry) => editable.has(String(entry.key)))
        .map((entry) => String(entry.label ?? humanize(String(entry.key)))),
    }
  })
}

/** An address from a title: "Leave request (EU)" is `leave-request-eu`. */
export function slugOf(title: string, taken: readonly string[] = []): string {
  const slug = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
  if (slug === '' || !taken.includes(slug)) return slug
  let number = 2
  while (taken.includes(`${slug}-${number}`)) number += 1
  return `${slug}-${number}`
}

export interface FlowFile {
  readonly slug: string
  readonly title: string
  readonly definition: Definition
}

/** Read a file that was exported or pulled, or say why it is none. */
export function readFlowFile(name: string, text: string): FlowFile | { readonly error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: `${name} is not a form file. It does not hold JSON.` }
  }
  if (!isData(value) || listOf(value.steps).length === 0) {
    return { error: `${name} is not a form file. It names no steps.` }
  }
  const { $schema: _, ...definition } = value
  const base = name.replace(/(\.flow)?\.json$/i, '')
  return { slug: slugOf(base), title: humanize(base), definition }
}

/** The order that a form file is read in, from what it is to what it holds. */
const ORDER = [
  'schemaVersion',
  'title',
  'description',
  'category',
  'undoHours',
  'finalStep',
  'key',
  'control',
  'label',
  'targets',
  'when',
  'effect',
  'required',
  'options',
  'fields',
  'sections',
  'visible',
  'editable',
  'outcomes',
  'completion',
  'transitions',
]
const rank = (key: string): number => {
  const at = ORDER.indexOf(key)
  return at === -1 ? ORDER.length : at
}
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered)
  if (!isData(value)) return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([key, entry]) => [key, ordered(entry)])
  )
}

/** A definition as a file: `coforms flow push` and Import take it back. */
export const fileOf = (definition: Data): string =>
  `${JSON.stringify(ordered(definition), null, 2)}\n`
