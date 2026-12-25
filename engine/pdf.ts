// Issue OU-1, FM-3, VT-2, VT-5, VT-8, FM-8, I4, I6, I8: a request on paper.
//
// The renderer is a read of the request, never a second decision. The caller
// gives it the `InstanceView` that the engine's rules decided (FM-3): the
// visible fields and only the values that the reader may read. A hidden field and
// a hidden value are absent from the input, so they cannot reach the page (I8).
// The approvals come from the timeline of the request and the tracker, and the
// comments are the ones that the caller read for this person.
//
// The page has the order of the request page: what it is about and where it
// stands, the answers in two columns, the approvals, the signatures and the
// comments. It is deterministic for the same input and clock (I6). Its words are
// those of the screens (engine/wording.ts); no key, id or event type is on it.

import type { Comment } from './comments.js'
import { type FlowDefinition, type FlowStep, fieldsOf } from './definition.js'
import type { InstanceView } from './instances.js'
import { type RowTable, tableOf } from './rows.js'
import { SIGNATURE_BOX, type SignatureView } from './signature.js'
import type { TimelineEntry } from './timeline.js'
import { pathOf, type TrackerStep } from './tracker.js'
import { type FontSource, INK, Paper, SOFT, type TableRow, type TextStyle } from './typeset.js'
import {
  type AnswerField,
  amountValue,
  answerWords,
  dayAndTime,
  fullTime,
  humanize,
  listed,
  type Named,
  outcomePast,
  partNames,
  preparedBy,
  type StatusTone,
  statusWords,
  stepName,
  through,
} from './wording.js'

export type { FontSource } from './typeset.js'

/** What an agent did shows its name beside the person (AG-2, AG-4). */
type OfAgent = { readonly agent?: { readonly name: string } }
type ShownEntry = Omit<TimelineEntry, 'via' | 'prepared'> &
  OfAgent & { readonly prepared?: { readonly changed: boolean } & OfAgent }

/** The input of one PDF render (OU-1): the read, what names it, and the one clock. */
export type InstancePdfInput = {
  /** The title of the form (I14). */
  readonly form: string
  /** The number of the request (ADR 0026). */
  readonly number: string
  /** What the request is about, for this reader. */
  readonly subject: string
  /** The name of the organization; empty leaves it out. */
  readonly organization: string
  readonly timeZone: string
  /** The name of the person who prints it. */
  readonly printedBy: string
  /** The injected clock (I6), in milliseconds since the epoch. */
  readonly now: number
  /** The version of the form that the request runs (DF-2): its steps and sections give the names. */
  readonly definition: FlowDefinition
  /** The step whose form the page shows, when the reader asked for one (OU-1). */
  readonly step?: string
  readonly starter?: string
  /** Who can take the open step now (AS-1). */
  readonly assignees?: readonly string[]
  /** The answers and the status as the engine read them for this person (FM-3, I8). */
  readonly view: InstanceView
  /** The display names of people, by principal (ID-4). */
  readonly names: Readonly<Record<string, string>>
  /** The request's own timeline entries, in log order (VT-5, I4). */
  readonly timeline: readonly ShownEntry[]
  /** The comments that this person reads and that may leave the product (VT-8). */
  readonly comments?: readonly (Comment & OfAgent)[]
  readonly fonts?: FontSource
}

const BODY: TextStyle = { size: 10 }
const LABEL: TextStyle = { size: 8.5, color: SOFT }
const SMALL: TextStyle = { size: 9, color: SOFT }
const HEADING: TextStyle = { size: 12, bold: true }
/** Between the two columns of answers. */
const GAP = 28

/** The surface and the text of a status, as the badge of the interface has them. */
const TONES: Readonly<Record<StatusTone, readonly [surface: string, text: string]>> = {
  neutral: ['#f2f3f5', INK],
  accent: ['#e8eefa', '#1b4a9c'],
  success: ['#e4f3e8', '#1d6134'],
  warning: ['#fbf0d3', '#6f4a00'],
  error: ['#fce9e8', '#9c1f22'],
}

/** Render one request as a PDF (OU-1). The same input and clock give the same bytes (I6). */
export function renderInstancePdf(input: InstancePdfInput): Buffer {
  const title = `${input.number} ${input.subject}`
  const time = new Date(input.now)
  const paper = new Paper(input.fonts ?? (() => undefined), {
    Title: title,
    Subject: input.form,
    Author: input.organization === '' ? 'CoForms' : input.organization,
    Creator: 'CoForms',
    CreationDate: time,
    ModDate: time,
  })
  const nameOf = (person: string | undefined): string =>
    person === undefined ? 'Unknown person' : (input.names[person] ?? 'Unknown person')

  writeHead(paper, input, nameOf)
  writeAnswers(paper, input, nameOf)
  writeApprovals(paper, input, nameOf)
  writeSignatures(paper, input, nameOf)
  writeComments(paper, input, nameOf)

  return paper.finish(
    [title, input.organization],
    `Printed by ${input.printedBy} on ${fullTime(input.now, input.timeZone)}`
  )
}

type NameOf = (person: string | undefined) => string

/** What the request is about, where it stands, and the facts beside its title on the screen. */
function writeHead(paper: Paper, input: InstancePdfInput, nameOf: NameOf): void {
  const { view, timeline, timeZone } = input
  const { status, tracker } = view
  const open = tracker.find(({ key }) => key === status.currentStep)
  if (input.organization !== '') paper.text(input.organization, { ...SMALL, bold: true })
  paper.y += 10
  paper.text(input.subject, { size: 18, bold: true })
  paper.y += 5

  const { label, tone } = statusWords({
    state: status.state,
    ...(view.ended === undefined ? {} : { result: view.ended.result }),
    unassigned: status.queue !== undefined,
    returned: open?.state === 'sent-back',
    opened: status.holder !== undefined || (open?.decisions ?? []).length > 0,
  })
  const [surface, ink] = TONES[tone]
  const badge: TextStyle = { size: 9, bold: true, color: ink }
  const wide = paper.widthOf(label, badge) + 14
  paper.document.roundedRect(paper.left, paper.y, wide, 18, 3).fill(surface)
  paper.put(label, badge, { x: paper.left + 7, y: paper.y + 3, width: wide })
  const beside = { x: paper.left + wide + 10, y: paper.y + 2, width: paper.width - wide - 10 }
  const line = input.subject === input.form ? input.number : `${input.number}  ·  ${input.form}`
  paper.put(paper.cut(line, BODY, beside.width), { ...BODY, color: SOFT }, beside)
  paper.y += 30

  const submitted = timeline.find(({ type, undone }) => type === 'instance.submitted@1' && !undone)
  const last = timeline.findLast(({ undone }) => undone !== true)
  const over = status.currentStep === undefined && status.state !== 'draft'
  const facts: [string, string][] = [
    ['Requester', nameOf(input.starter)],
    ['Submitted', submitted === undefined ? 'Not submitted' : dayAndTime(submitted.at, timeZone)],
  ]
  if (over) {
    const at = view.ended?.at ?? view.closedAt ?? last?.at
    if (at !== undefined) facts.push([`${label} on`, dayAndTime(at, timeZone)])
  } else if (status.currentStep !== undefined) {
    facts.push([
      `Step ${status.step} of ${status.totalSteps}`,
      stepName(input.definition, status.currentStep),
    ])
    if (open?.dueAt !== undefined) facts.push(['Due', dayAndTime(open.dueAt, timeZone)])
  }
  grid(paper, facts, facts.length, 14, { size: 9.5 })
  if (view.withdrawal !== undefined) {
    const reason = view.closeReason === undefined ? '' : `: ${view.closeReason}`
    paper.y += 8
    paper.text(`${label} by ${nameOf(view.closedBy)}${reason}`, BODY)
  }
  if (input.step !== undefined && input.step !== status.currentStep) {
    paper.y += 8
    paper.text(`Shows the form of the step ${stepName(input.definition, input.step)}.`, SMALL)
  }
  paper.y += 14
}

/** Labels over values in equal columns, one row after the other. */
function grid(
  paper: Paper,
  cells: readonly (readonly [label: string, value: string, blank?: boolean])[],
  columns: number,
  gap = GAP,
  body = BODY
): void {
  const width = (paper.width - gap * (columns - 1)) / columns
  for (let from = 0; from < cells.length; from += columns) {
    const row = cells.slice(from, from + columns)
    const labels = Math.max(...row.map(([label]) => paper.heightOf(label, LABEL, width)))
    const values = Math.max(...row.map(([, value]) => paper.heightOf(value, body, width)))
    paper.room(labels + values + 2)
    row.forEach(([label, value, blank], index) => {
      const x = paper.left + index * (width + gap)
      // Labels of one line stand on the value, also beside a label of two.
      const label_ = paper.heightOf(label, LABEL, width)
      paper.put(label, LABEL, { x, y: paper.y + labels - label_, width })
      paper.put(value, blank === true ? { ...body, color: SOFT } : body, {
        x,
        y: paper.y + labels + 1,
        width,
      })
    })
    paper.y += labels + values + (from + columns < cells.length ? 11 : 2)
  }
}

/** A heading that never ends a page: what follows needs some room too. */
function heading(paper: Paper, text: string): void {
  // A page that starts with a section has the rule of its running head.
  if (!paper.room(92)) {
    paper.y += 8
    paper.rule()
    paper.y += 11
  }
  paper.text(text, HEADING)
  paper.y += 7
}

const NOTHING = 'Not answered'

/** The answers as the step sees them, in the sections and the two columns of the request page. */
function writeAnswers(paper: Paper, input: InstancePdfInput, nameOf: NameOf): void {
  const { view } = input
  const fields = view.fields.filter(({ control }) => control !== 'static')
  const sections = groupBySection(fields, sectionOf(input))
  if (sections.length === 0) {
    heading(paper, 'Answers')
    paper.text('This step shows no answers.', { ...BODY, color: SOFT })
  }
  for (const section of sections) {
    heading(paper, section.title)
    let cells: [string, string, boolean][] = []
    const flush = (): void => {
      if (cells.length > 0) {
        grid(paper, cells, 2)
        paper.y += 9
      }
      cells = []
    }
    for (const field of section.fields) {
      const value = view.values[field.key]
      const label = field.label ?? humanize(field.key)
      if (field.control === 'repeating') {
        flush()
        const table = tableOf(label, value)
        // One of the two is enough when an amount of the section says the total of the rows.
        const stated = section.fields.some(
          ({ key, control }) => control === 'money' && view.values[key] === table.total
        )
        writeRows(paper, table, field, { named: table.title !== section.title, summed: !stated })
        continue
      }
      if (field.control === 'signature') {
        const signed = view.signatures?.find((one) => one.field === field.key)
        cells.push([
          label,
          signed === undefined ? 'Not signed' : `Signed by ${nameOf(signed.signer)}`,
          signed === undefined,
        ])
        continue
      }
      const words = answerWords(field, value, (person) => input.names[person])
      if (field.control === 'long-text' && words !== '') {
        flush()
        // The label stays with its text, and a short text stays on one page.
        paper.room(14 + Math.min(56, paper.heightOf(words, BODY)))
        paper.text(label, LABEL)
        paper.y += 1
        paper.text(words, BODY)
        paper.y += 10
        continue
      }
      cells.push([label, words === '' ? NOTHING : words, words === ''])
    }
    flush()
  }
}

type ViewField = AnswerField
type SectionName = { readonly key: string; readonly title: string }

/** The section that shows a field: that of the printed step first, else of the first step with one. */
function sectionOf({ definition, step, view }: InstancePdfInput): (key: string) => SectionName {
  const printed = step ?? view.status.currentStep
  const steps = [...definition.steps].sort(
    (a, b) => Number(b.key === printed) - Number(a.key === printed)
  )
  return (key) => {
    for (const { sections = [] } of steps) {
      const found = sections.find((section) => section.fields.some((field) => field.key === key))
      if (found === undefined) continue
      const { label }: Partial<Named> = found
      return { key: found.key, title: label ?? humanize(found.key) }
    }
    return { key: '', title: 'Answers' }
  }
}

function groupBySection(
  fields: readonly ViewField[],
  of: (key: string) => SectionName
): readonly { readonly title: string; readonly fields: readonly ViewField[] }[] {
  const groups = new Map<string, { title: string; fields: ViewField[] }>()
  for (const field of fields) {
    const { key, title } = of(field.key)
    const group = groups.get(key) ?? { title, fields: [] }
    groups.set(key, group)
    group.fields.push(field)
  }
  return [...groups.values()]
}

/** A repeating section as a table, with the amount of each row and the total. */
function writeRows(
  paper: Paper,
  table: RowTable,
  field: ViewField,
  { named, summed }: { readonly named: boolean; readonly summed: boolean }
): void {
  const { columns, rows, amounts, total } = table
  paper.room(60)
  if (named) {
    paper.text(table.title, LABEL)
    paper.y += 4
  }
  if (rows.length === 0) {
    paper.text('No rows', { ...BODY, color: SOFT })
    paper.y += 10
    return
  }
  const money = (value: number): string => amountValue(value, field.currency)
  const lines: TableRow[] = rows.map((row, index) => ({
    cells: [
      ...columns.map(({ key, kind }) =>
        answerWords({ ...field, control: kind === 'money' ? 'money' : 'text' }, row[key])
      ),
      ...(amounts === undefined ? [] : [money(amounts[index])]),
    ],
  }))
  if (total !== undefined && summed && rows.length > 1) {
    const sum =
      amounts === undefined ? columns.findIndex(({ kind }) => kind === 'money') : columns.length
    const cells = Array.from({ length: columns.length + (amounts === undefined ? 0 : 1) }, () => '')
    if (sum !== 0) cells[0] = 'Total'
    cells[sum] = money(total)
    lines.push({ cells, bold: true })
  }
  paper.table(
    [
      ...columns.map(({ label, kind }) => ({ label, end: kind !== 'text' })),
      ...(amounts === undefined ? [] : [{ label: 'Amount', end: true }]),
    ],
    lines
  )
  paper.y += 12
}

/** The events that say what a person decided. */
const DECIDED: Readonly<Record<string, string>> = {
  'instance.submitted@1': 'Submitted',
  'step.completed@1': 'Completed',
  'step.decided@1': 'Decided',
  'step.sent-back@1': 'Returned for changes',
}

/** Who did what at which step and when, then who it waits for (VT-2, VT-5, AS-7, I4). */
function writeApprovals(paper: Paper, input: InstancePdfInput, nameOf: NameOf): void {
  const { definition, timeline, timeZone, view } = input
  const first = definition.steps[0]?.key
  const labelsOf = (key: string | undefined): Named['outcomeLabels'] => {
    const step: (FlowStep & Partial<Named>) | undefined = definition.steps.find(
      (one) => one.key === key
    )
    return step?.outcomeLabels
  }
  const withPart = (key: string, part: string | undefined): string => {
    const step = definition.steps.find((one) => one.key === key)
    return `${stepName(definition, key)}${part === undefined ? '' : `: ${partNames(step, [part])}`}`
  }
  const rows: TableRow[] = timeline
    .filter(({ type, undone }) => DECIDED[type] !== undefined && undone !== true)
    .map((entry) => ({
      cells: [
        withPart(entry.step ?? first ?? '', entry.part),
        // A decision for a person who was away names both (AS-8).
        through(
          entry.standsFor === undefined
            ? nameOf(entry.actor)
            : `${nameOf(entry.actor)} for ${nameOf(entry.standsFor)}`,
          entry.agent?.name
        ),
        entry.outcome === undefined
          ? DECIDED[entry.type]
          : outcomePast(entry.outcome, labelsOf(entry.step)),
        dayAndTime(entry.at, timeZone),
      ],
      note: noteOf(entry, nameOf),
    }))
  const open = view.tracker.find(({ key }) => key === view.status.currentStep)
  if (open !== undefined) rows.push(...waitingRows(open, input, nameOf))
  heading(paper, 'Approvals')
  if (rows.length === 0) {
    paper.text('Nobody has acted on this request.', { ...BODY, color: SOFT })
  } else {
    paper.table(
      [{ label: 'Step' }, { label: 'Person' }, { label: 'Outcome' }, { label: 'Date' }],
      rows
    )
  }
  const named = (steps: readonly TrackerStep[]): readonly string[] =>
    steps.map(({ key }) => stepName(definition, key))
  const path = pathOf(view.tracker)
  const skipped = view.tracker.flatMap((step) =>
    path.includes(step)
      ? (step.parts ?? [])
          .filter((part) => part.state === 'skipped' || part.notNeeded === true)
          .map(({ key, label }) => `${label ?? humanize(key)} (${stepName(definition, step.key)})`)
      : named([step])
  )
  const later = open === undefined ? [] : named(path.filter(({ state }) => state === 'not-reached'))
  if (skipped.length + later.length > 0) paper.y += 7
  if (skipped.length > 0) paper.text(`Not needed: ${skipped.join(', ')}.`, SMALL)
  if (later.length > 0) paper.text(`Still to come: ${later.join(', ')}.`, SMALL)
  paper.y += 6
}

/** The comment of a decision, and the agent that prepared it (AG-4). */
function noteOf({ actor, comment, prepared }: ShownEntry, nameOf: NameOf): string | undefined {
  const agent = prepared?.agent?.name
  const by =
    prepared === undefined || agent === undefined
      ? undefined
      : `${preparedBy(agent, prepared.changed, nameOf(actor))}.`
  return [comment, by].filter((part) => part !== undefined).join('\n') || undefined
}

/**
 * The open step: a row for its holder, or for the people who still have to
 * decide. On a step with parts each part that waits has its row (WF-6).
 */
function waitingRows(
  open: TrackerStep,
  { definition, timeZone, view, assignees = [] }: InstancePdfInput,
  nameOf: NameOf
): readonly TableRow[] {
  const step = stepName(definition, open.key)
  const dueWords = (at: number | undefined): string =>
    at === undefined ? '' : `Due ${dayAndTime(at, timeZone)}`
  if (open.parts !== undefined) {
    return open.parts
      .filter(({ state }) => state === 'waiting')
      .map(({ key, label, pending = [], dueAt, required = 1, approvals = 0, unroutable }) => ({
        cells: [
          `${step}: ${label ?? humanize(key)}`,
          pending.length === 0 ? 'No assignee' : peopleNamed(pending.map(nameOf), 'and'),
          'Waiting',
          dueWords(dueAt),
        ],
        note:
          unroutable === true && pending.length > 0
            ? 'Too few people can decide'
            : required > 1
              ? `${approvals} of ${required} approvals`
              : undefined,
      }))
  }
  const due = dueWords(open.dueAt)
  const done = (open.decisions ?? []).filter(({ outcome }) => outcome === open.approves).length
  const note = open.required === undefined ? undefined : `${done} of ${open.required} approvals`
  if (view.status.queue !== undefined) return [{ cells: [step, 'No assignee', 'Waiting', due] }]
  // Those who still have to decide, or those who can take it, as the page says it.
  const waiting = open.pending ?? (open.holder === undefined ? assignees : [])
  if (waiting.length > 0) {
    const named = peopleNamed(waiting.map(nameOf), open.pending === undefined ? 'or' : 'and')
    return [{ cells: [step, named, 'Waiting', due], note }]
  }
  return [
    open.holder === undefined
      ? { cells: [step, 'Not claimed', 'Waiting', due], note }
      : { cells: [step, nameOf(open.holder), 'In review', due], note },
  ]
}

/** The names of a few people, or of three and how many more. */
function peopleNamed(people: readonly string[], joint: 'or' | 'and'): string {
  return people.length > 4
    ? `${people.slice(0, 3).join(', ')} and ${people.length - 3} more`
    : listed(people, joint)
}

/** The width of a drawn signature on the page (points). */
const MARK = 170

/** The signatures: the mark, who, when, what it means and what the check found (FM-8, ADR 0020). */
function writeSignatures(paper: Paper, input: InstancePdfInput, nameOf: NameOf): void {
  const signatures = input.view.signatures ?? []
  if (signatures.length === 0) return
  heading(paper, 'Signatures')
  for (const signature of signatures) {
    const x = paper.left + MARK + GAP
    const width = paper.width - MARK - GAP
    const by = `${nameOf(signature.signer)}, ${stepName(input.definition, signature.step)}`
    const words: readonly (readonly [string, TextStyle])[] = [
      [signature.statement, BODY],
      [by, { ...BODY, bold: true }],
      [
        `Signed on ${fullTime(signature.at, input.timeZone)}, ${signature.method === 'drawn' ? 'drawn by hand' : 'typed'}`,
        SMALL,
      ],
      [
        checkWords(signature),
        { size: 9, color: signature.state === 'valid' ? TONES.success[1] : TONES.error[1] },
      ],
      ...(signature.hash === undefined
        ? []
        : ([[`Fingerprint ${signature.hash.slice(0, 16)}`, { ...LABEL }]] as const)),
    ]
    const height = words.reduce(
      (sum, [text, style]) => sum + paper.heightOf(text, style, width) + 2,
      0
    )
    const mark = (SIGNATURE_BOX.height * MARK) / SIGNATURE_BOX.width + 8
    paper.room(Math.min(500, Math.max(height, mark)))
    const top = paper.y
    drawMark(paper, signature, top)
    for (const [text, style] of words) {
      paper.text(text, style, { x, width })
      paper.y += 2
    }
    // The text can go on over the page; the mark stands on the page where it began.
    paper.y = (paper.y < top ? paper.y : Math.max(paper.y, top + mark)) + 12
  }
}

/** Draw the mark on a line: the strokes from their numbers, or the name as it was typed. */
function drawMark(paper: Paper, signature: SignatureView, top: number): void {
  const { document, left } = paper
  const scale = MARK / SIGNATURE_BOX.width
  const bottom = top + SIGNATURE_BOX.height * scale
  if (signature.strokes === undefined) {
    const size = Math.min(
      20,
      (20 * MARK) / Math.max(1, paper.widthOf(signature.name ?? '', { size: 20 }))
    )
    document.save()
    // The letters lean, as on a line that a hand signed.
    document.transform(1, 0, -0.2, 1, 0.2 * (bottom - 6), 0)
    paper.put(
      signature.name ?? '',
      { size },
      { x: left, y: bottom - 8 - size * 1.1, width: MARK * 2 }
    )
    document.restore()
  } else {
    document.save().translate(left, top).scale(scale)
    for (const stroke of signature.strokes) {
      document.moveTo(stroke[0], stroke[1])
      for (let index = 2; index < stroke.length; index += 2) {
        document.lineTo(stroke[index], stroke[index + 1])
      }
      document.lineWidth(5).lineCap('round').lineJoin('round').stroke(INK)
    }
    document.restore()
  }
  document
    .moveTo(left, bottom)
    .lineTo(left + MARK, bottom)
    .lineWidth(0.75)
    .stroke('#8a919b')
}

/** What the check found, in words. */
function checkWords(signature: SignatureView): string {
  if (signature.state === 'valid') return 'Valid: nothing changed after the signature'
  const names = signature.changed.map(({ key, label }) => label ?? humanize(key))
  if (signature.otherChange === true) {
    names.push(names.length === 0 ? 'the form or an answer that is not shown' : 'more')
  }
  return `Changed after the signature: ${names.join(', ')}`
}

/** The conversation, an answer under the comment that it answers (VT-8). */
function writeComments(paper: Paper, input: InstancePdfInput, nameOf: NameOf): void {
  const comments = input.comments ?? []
  if (comments.length === 0) return
  heading(paper, 'Comments')
  const labels = new Map(
    input.definition.steps.flatMap(fieldsOf).map(({ key, label }) => [key, label ?? humanize(key)])
  )
  const threads = comments.filter(({ replyTo }) => replyTo === undefined)
  for (const thread of threads) {
    for (const comment of [thread, ...comments.filter(({ replyTo }) => replyTo === thread.id)]) {
      const indent = comment === thread ? 0 : 18
      const at = { x: paper.left + indent, width: paper.width - indent }
      const who = through(nameOf(comment.actor), comment.agent?.name)
      const { about } = comment
      const place =
        about === undefined
          ? ''
          : ` about ${'field' in about ? (labels.get(about.field) ?? humanize(about.field)) : stepName(input.definition, about.step)}`
      const when = `${dayAndTime(comment.at, input.timeZone)}${place}${comment.correctedAt === undefined ? '' : ', corrected'}`
      paper.room(32)
      const name = paper.widthOf(who, { ...BODY, bold: true })
      paper.put(who, { ...BODY, bold: true }, { ...at, y: paper.y })
      if (name + 10 < at.width / 2) {
        const width = at.width - name - 10
        paper.put(paper.cut(when, SMALL, width), SMALL, {
          x: at.x + name + 10,
          y: paper.y + 1,
          width,
        })
        paper.y += 15
      } else {
        paper.y += paper.heightOf(who, { ...BODY, bold: true }, at.width)
        paper.text(when, SMALL, at)
      }
      paper.text(comment.text, BODY, at)
      paper.y += 9
    }
  }
}
