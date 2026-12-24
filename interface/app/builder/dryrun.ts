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
import { el, press } from './dom.js'
import { fieldLabels, fieldName } from './edits.js'
import { type BuilderField, conditionOf, conditionText, splitList } from './model.js'
import { type Builder, input, messageOf, row, select } from './state.js'

export function renderDryRun(builder: Builder): HTMLElement {
  const { dry } = builder
  const versions = Array.from(
    { length: builder.publishedVersion ?? 0 },
    (_, index) => (builder.publishedVersion ?? 0) - index
  )
  return el(
    'section',
    { class: 'b-dry', key: 'dry run', dataset: { dryPanel: '' } },
    el('h2', {}, 'Dry run'),
    el('p', { class: 'hint' }, 'Sends nothing and keeps nothing.'),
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
        row(
          fieldName(field),
          input({
            value: dry.data.get(field.key) ?? '',
            where: `dry-run/${field.key}`,
            type: field.control === 'number' || field.control === 'money' ? 'number' : 'text',
            placeholder: ['yes-no', 'checkbox'].includes(field.control) ? 'true or false' : '',
            dataset: { dryField: field.key },
            onInput: (value) => dry.data.set(field.key, value),
          })
        )
      ),
    row(
      'As another person',
      input({
        value: dry.as,
        where: 'dry-run/as',
        dataset: { dryAs: '' },
        placeholder: 'Their id',
        onInput: (value) => (dry.as = value),
      }),
      'Needs the permission org.impersonate; the log records it.'
    ),
    row(
      'Move the clock forward, in minutes',
      input({
        value: dry.advance,
        where: 'dry-run/advance',
        type: 'number',
        min: '0',
        dataset: { dryAdvance: '' },
        onInput: (value) => (dry.advance = value),
      })
    ),
    press({ label: 'Run', dataset: { dryGo: '' }, onClick: () => void run(builder) }),
    el('p', { class: 'status error', dataset: { dryStatus: '' } }, dry.error ?? ''),
    dry.result === undefined ? null : renderResult(builder, dry.result)
  )
}

function advanceOf(text: string): number {
  return /^(0|[1-9][0-9]*)$/.test(text.trim()) ? Number(text.trim()) : 0
}

/** Post the dry run with the panel's inputs and keep the answer or the refusal (DR-1, DR-5). */
async function run(builder: Builder): Promise<void> {
  const { dry } = builder
  const data: Record<string, unknown> = {}
  for (const field of builder.model.steps[0]?.fields ?? []) {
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
}

/** The value an input names, typed by its control (FM-1): a number, a boolean or the text. */
function typedValue(field: BuilderField, text: string): unknown {
  const trimmed = text.trim()
  if (field.control === 'number' || field.control === 'money')
    return /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(trimmed) ? Number(trimmed) : trimmed
  if (field.control === 'yes-no' || field.control === 'checkbox')
    return trimmed === 'true' || trimmed === 'yes'
  return field.control === 'multi-select' ? splitList(trimmed) : trimmed
}

function renderResult(builder: Builder, result: DryRunResult): HTMLElement {
  const labels = fieldLabels(builder.model)
  const advance = advanceOf(builder.dry.advance)
  const skipped = new Map(result.route.skipped.map((entry) => [entry.step, entry.condition]))
  const firstKey = builder.model.steps[0]?.key
  const who = (step: string): string => {
    const assignees = result.assignees.filter((entry) => entry.step === step)
    if (step === firstKey && assignees.length === 0) return 'the request form'
    const words = assignees.map(
      (entry) =>
        `${targetText(entry.target)} → ${entry.members.length === 0 ? 'nobody (unroutable)' : entry.members.join(', ')}`
    )
    return words.join('; ') || 'no assignee'
  }
  return el(
    'div',
    { class: 'b-dry-result', dataset: { dryResult: '' } },
    el(
      'p',
      { dataset: { dryClock: '' } },
      `Ran ${result.version === 'draft' ? 'the draft' : `version ${result.version}`} as ${result.actor}. Simulated clock: ${new Date(result.now).toISOString()}${advance === 0 ? '' : `, moved forward ${advance} minutes`}.`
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
            class: condition === undefined ? '' : 'muted',
            dataset: { dryStep: step, dryState: condition === undefined ? 'active' : 'skipped' },
          },
          condition === undefined
            ? `${step}: ${who(step)}`
            : `${step}: skipped, ${conditionText(conditionOf(condition), labels)}`
        )
      })
    ),
    el(
      'p',
      { dataset: { dryNext: '' } },
      result.next === undefined
        ? 'A submit completes the flow: no step follows the request form.'
        : `A submit routes to ${result.next}.`
    ),
    el('h3', {}, 'Emails it would send'),
    el(
      'ul',
      { dataset: { dryInbox: '' } },
      result.intents.length === 0
        ? el('li', {}, 'No email would be sent.')
        : result.intents.map((intent) =>
            el('li', { dataset: { dryMail: intent.operation } }, mailText(intent))
          )
    ),
    ...calls(result),
    el('h3', {}, 'Timers'),
    el(
      'ul',
      { dataset: { dryTimers: '' } },
      result.timers.length === 0
        ? el('li', {}, 'The next step sets no reminder and no deadline.')
        : result.timers.map((timer) =>
            el(
              'li',
              { dataset: { dryTimer: timer.kind, dryFired: String(timer.fired) } },
              `${timer.kind} of ${timer.step} at ${new Date(timer.fireAt).toISOString()}: ${timer.fired ? 'fired' : 'pending'}`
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
  return entry === undefined ? 'target' : `${entry[0]}:${String(entry[1])}`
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
function mailText(intent: DryRunIntent): string {
  const { to, step, adds } = intent.payload
  const kind = MAIL_WORDS[intent.operation] ?? intent.operation
  const more = Array.isArray(adds) && adds.length > 0 ? `, adds ${adds.map(String).join(', ')}` : ''
  return `${kind} to ${typeof to === 'string' ? to : 'nobody'}${typeof step === 'string' && step !== '' ? ` for ${step}` : ''}${more}`
}
