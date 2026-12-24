// Issue #264, #294, DR-1, DR-3, DR-4, DR-5, DR-6, S01, S05, S08, S12: the
// dry-run panel: data for the first step, the version to run, the person to
// run as and a clock that moves forward; and the answer: the route, who gets
// each step, the emails it would send and the timers. The server stores
// nothing of a run, and records only a run as another person.

import {
  type DryRunCall,
  type DryRunIntent,
  type DryRunResult,
  dryRunFlow,
} from '../../client/client.js'
import { ply } from '../ui.js'
import { el, press } from './dom.js'
import { fieldLabels, fieldName, readsOf, wordsOf } from './edits.js'
import { type BuilderField, conditionOf, conditionText, optionList, splitList } from './model.js'
import { type Builder, input, messageOf, nameOf, row, select, targetWords } from './state.js'

export function renderDryRun(builder: Builder): HTMLElement {
  const { dry } = builder
  const versions = Array.from(
    { length: builder.publishedVersion ?? 0 },
    (_, index) => (builder.publishedVersion ?? 0) - index
  )
  return el(
    'aside',
    { class: 'b-dry', key: 'dry run', dataset: { dryPanel: '' }, aria: { label: 'Dry run' } },
    el(
      'header',
      { class: 'b-dry-head' },
      el('h2', {}, 'Dry run'),
      press({
        label: 'Close the dry run',
        icon: 'close',
        iconOnly: true,
        kind: 'quiet',
        dataset: { dryClose: '' },
        onClick: () => {
          dry.open = false
          builder.render()
        },
      })
    ),
    el('p', { class: 'hint' }, 'Who would get it, with these answers. Sends nothing.'),
    row(
      'Version',
      select({
        value: dry.version,
        where: 'dry-run/version',
        dataset: { dryVersion: '' },
        choices: [
          ['draft', 'The draft'],
          ...versions.map((number) => [String(number), `Version ${number}`] as const),
        ],
        onPick: (value) => (dry.version = value),
      })
    ),
    (builder.model.steps[0]?.fields ?? [])
      .filter((field) => field.key !== '' && !['static', 'signature'].includes(field.control))
      .map((field) =>
        row(`${fieldName(field)}${field.required ? ' *' : ''}`, renderAnswer(builder, field))
      ),
    el(
      'details',
      { class: 'b-group-box', key: 'more', dataset: { group: 'dry' } },
      el('summary', {}, el('span', { class: 'b-group-title' }, 'As someone else, or later')),
      el(
        'div',
        { class: 'b-group-body' },
        row(
          'Started by',
          input({
            value: dry.as,
            where: 'dry-run/as',
            dataset: { dryAs: '' },
            placeholder: 'You',
            list: 'b-people-ids',
            onInput: (value) => (dry.as = value),
          }),
          dry.as === ''
            ? 'The id of a person. It needs a permission, and the log records it.'
            : nameOf(builder, dry.as)
        ),
        el(
          'datalist',
          { id: 'b-people-ids' },
          builder.directory.users.map((entry) =>
            el('option', { value: entry.target.replace(/^user:/, '') }, entry.name)
          )
        ),
        row(
          'Look ahead, in minutes',
          input({
            value: dry.advance,
            where: 'dry-run/advance',
            type: 'number',
            min: '0',
            placeholder: '0',
            dataset: { dryAdvance: '' },
            onInput: (value) => (dry.advance = value),
          }),
          'A day is 1440. Shows the reminders that would have gone out.'
        )
      )
    ),
    press({
      label: 'Run',
      kind: 'primary',
      dataset: { dryGo: '' },
      onClick: () => void run(builder),
    }),
    el('p', { class: 'status error', dataset: { dryStatus: '' } }, dry.error ?? ''),
    dry.result === undefined ? null : renderResult(builder, dry.result)
  )
}

/** One answer of the first step, with the choices it has. */
function renderAnswer(builder: Builder, field: BuilderField): HTMLElement {
  const { dry } = builder
  const value = dry.data.get(field.key) ?? ''
  const where = `dry-run/${field.key}`
  const dataset = { dryField: field.key }
  const pick = (choices: readonly (readonly [string, string])[]): HTMLElement =>
    select({
      value,
      where,
      dataset,
      choices: [['', 'No answer'], ...choices],
      onPick: (next) => {
        dry.data.set(field.key, next)
        builder.render()
      },
    })
  if (field.control === 'yes-no' || field.control === 'checkbox')
    return pick(
      field.control === 'checkbox'
        ? [
            ['true', 'Checked'],
            ['false', 'Not checked'],
          ]
        : [
            ['yes', 'Yes'],
            ['no', 'No'],
          ]
    )
  if (field.control === 'select' || field.control === 'radio')
    return pick(optionList(field).map((option) => [option, option] as const))
  return input({
    value,
    where,
    type:
      field.control === 'number' || field.control === 'money'
        ? 'number'
        : field.control === 'date'
          ? 'date'
          : 'text',
    ...(field.control === 'user'
      ? { placeholder: 'The id of a person', list: 'b-people-ids' }
      : {}),
    dataset,
    onInput: (next) => dry.data.set(field.key, next),
  })
}

function advanceOf(text: string): number {
  return /^(0|[1-9][0-9]*)$/.test(text.trim()) ? Number(text.trim()) : 0
}

/** Post the dry run with the panel's inputs and keep the answer or the refusal (DR-1, DR-5). */
async function run(builder: Builder): Promise<void> {
  const { dry } = builder
  const data: Record<string, unknown> = {}
  const read = new Set(builder.model.steps.flatMap((step) => readsOf(step.skipWhen)))
  for (const field of builder.model.steps[0]?.fields ?? []) {
    if ((field.required || read.has(field.key)) && (dry.data.get(field.key) ?? '') === '') {
      // The engine asks for these, so a run starts from an example that shows in the panel.
      const example = exampleOf(builder, field)
      if (example !== undefined) dry.data.set(field.key, example)
    }
    const text = dry.data.get(field.key)
    if (text !== undefined && text.trim() !== '') data[field.key] = typedValue(field, text)
  }
  const advance = advanceOf(dry.advance)
  try {
    // The draft on the server is what runs, so the last edits go there first.
    if (dry.version === 'draft') await builder.sync.flush()
    dry.result = await dryRunFlow(
      {
        version: dry.version,
        data,
        ...(dry.as.trim() === '' ? {} : { as: dry.as.trim() }),
        ...(advance === 0 ? {} : { advanceMinutes: advance }),
      },
      builder.slug
    )
    dry.error = undefined
  } catch (error: unknown) {
    dry.result = undefined
    dry.error = messageOf(error)
  }
  builder.render()
  // The answer stands below the button, so a small screen brings it up.
  builder.root
    .querySelector('[data-dry-result], [data-dry-status]:not(:empty)')
    ?.scrollIntoView?.({ block: 'nearest' })
}

/** An answer for a field that must have one. */
function exampleOf(builder: Builder, field: BuilderField): string | undefined {
  switch (field.control) {
    case 'number':
    case 'money':
      return '100'
    case 'date':
      return new Date(builder.clock()).toISOString().slice(0, 10)
    case 'yes-no':
      return 'yes'
    case 'checkbox':
      return 'true'
    case 'email':
      return 'someone@example.org'
    case 'phone':
      return '555 0100'
    case 'user':
      return builder.actor
    case 'select':
    case 'radio':
    case 'multi-select':
      return optionList(field)[0]
    case 'text':
    case 'long-text':
      return 'Example'
    default:
      return undefined
  }
}

/** The value an input names, typed by its control (FM-1): a number, a boolean or the text. */
function typedValue(field: BuilderField, text: string): unknown {
  const trimmed = text.trim()
  if (field.control === 'number' || field.control === 'money')
    return /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(trimmed) ? Number(trimmed) : trimmed
  if (field.control === 'checkbox') return trimmed === 'true'
  return field.control === 'multi-select' ? splitList(trimmed) : trimmed
}

function renderResult(builder: Builder, result: DryRunResult): HTMLElement {
  const labels = fieldLabels(builder.model)
  const advance = advanceOf(builder.dry.advance)
  const skipped = new Map(result.route.skipped.map((entry) => [entry.step, entry.condition]))
  const firstKey = builder.model.steps[0]?.key
  const who = (step: string): string => {
    const assignees = result.assignees.filter((entry) => entry.step === step)
    if (step === firstKey && assignees.length === 0) return 'whoever starts it'
    const words = assignees.map((entry) =>
      entry.members.length === 0
        ? `${targetWords(builder, targetText(entry.target))}, which is nobody now`
        : entry.members.map((member) => nameOf(builder, member)).join(', ')
    )
    return words.join('; ') || 'nobody'
  }
  return el(
    'div',
    { class: 'b-dry-result', dataset: { dryResult: '' } },
    el(
      'p',
      { dataset: { dryClock: '' } },
      `Ran ${result.version === 'draft' ? 'the draft' : `version ${result.version}`} as ${result.actor === builder.actor ? 'you' : nameOf(builder, result.actor)}${advance === 0 ? '' : `, moved forward ${advance} minutes, to ${when(result.now)}`}.`
    ),
    el('h3', {}, 'Route'),
    el(
      'ol',
      { dataset: { dryRoute: '' } },
      orderedSteps(builder, result).map((step) => {
        const condition = skipped.get(step)
        return el(
          'li',
          {
            class: `${ply(builder.model.steps.findIndex((entry) => entry.key === step))}${condition === undefined ? '' : ' muted'}`,
            dataset: { dryStep: step, dryState: condition === undefined ? 'active' : 'skipped' },
          },
          condition === undefined
            ? [el('strong', {}, wordsOf(step)), ' ', who(step)]
            : [
                el('strong', {}, wordsOf(step)),
                ` skipped, because ${conditionText(conditionOf(condition), labels)}`,
              ]
        )
      })
    ),
    el(
      'p',
      { dataset: { dryNext: '' } },
      result.next === undefined
        ? 'Sending it finishes it: no step follows.'
        : `It goes to ${wordsOf(result.next)} first.`
    ),
    el('h3', {}, 'Emails'),
    el(
      'ul',
      { dataset: { dryInbox: '' } },
      result.intents.length === 0
        ? el('li', {}, 'None.')
        : result.intents.map((intent) =>
            el('li', { dataset: { dryMail: intent.operation } }, mailText(builder, intent))
          )
    ),
    ...calls(result),
    el('h3', {}, 'Reminders and deadlines'),
    el(
      'ul',
      { dataset: { dryTimers: '' } },
      result.timers.length === 0
        ? el('li', {}, 'No reminder and no deadline.')
        : result.timers.map((timer) =>
            el(
              'li',
              { dataset: { dryTimer: timer.kind, dryFired: String(timer.fired) } },
              `${TIMER_WORDS[timer.kind] ?? timer.kind} at ${wordsOf(timer.step)}, ${when(timer.fireAt)}${timer.fired ? ': gone out' : ''}`
            )
          )
    )
  )
}

/** The steps of a run in definition order: the model's keys, then any the answer adds. */
function orderedSteps(builder: Builder, result: DryRunResult): readonly string[] {
  const answered = [...result.route.active, ...result.route.skipped.map((entry) => entry.step)]
  const known = builder.model.steps.map((step) => step.key).filter((key) => answered.includes(key))
  return [...new Set([...known, ...answered])]
}

/** One target as text (AS-1): its kind and value. */
function targetText(target: Record<string, unknown>): string {
  const [entry] = Object.entries(target)
  if (entry === undefined) return ''
  return entry[0] === 'starter' ? 'starter' : `${entry[0]}:${String(entry[1])}`
}

const TIMER_WORDS: Readonly<Record<string, string>> = {
  reminder: 'Reminder',
  escalation: 'Overdue',
}

/** A moment as a person reads it, in their own time zone. */
function when(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

const MAIL_WORDS: Readonly<Record<string, string>> = {
  'send-assignment': 'Assignment',
  'send-reminder': 'Reminder',
  'send-escalation': 'Escalation',
}

/** The connector calls of the run: the reads it made and the writes it only shows (DR-2). */
function calls(result: DryRunResult): HTMLElement[] {
  if (result.reads.length + result.writes.length === 0) return []
  const line = (call: DryRunCall, text: string): HTMLElement =>
    el('li', { dataset: { dryCall: call.operation } }, text)
  return [
    el('h3', {}, 'Connector calls'),
    el(
      'ul',
      { dataset: { dryCalls: '' } },
      result.reads.map((call) =>
        line(call, `Read ${callText(call)}: ${call.outcome ?? 'not run'}`)
      ),
      result.writes.map((call) => line(call, `Would have sent ${callText(call)}`))
    ),
  ]
}

function callText(call: DryRunCall): string {
  const when = call.outcomes === undefined ? '' : ` on ${call.outcomes.join(' or ')}`
  return `${call.operation.replace(/^connector:/, '')} with ${JSON.stringify(call.params)} at ${call.step}${when}`
}

/** One preview email in words (DR-3): what it is, to whom, and for which step. */
function mailText(builder: Builder, intent: DryRunIntent): string {
  const { to, step, adds } = intent.payload
  const kind = MAIL_WORDS[intent.operation] ?? intent.operation
  const more =
    Array.isArray(adds) && adds.length > 0
      ? `, adds ${adds.map((entry) => targetWords(builder, String(entry))).join(', ')}`
      : ''
  return `${kind} to ${typeof to === 'string' ? nameOf(builder, to) : 'nobody'}${typeof step === 'string' && step !== '' ? `, for ${wordsOf(step)}` : ''}${more}`
}
