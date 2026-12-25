// DF-5, DF-6, S03, VT-6: the changes between two versions as sentences that a
// person can check. The server computes the difference and names who made each
// change; this says it in words, puts what can surprise people first, and says
// once what the definition repeats on every step that shows a field.

import { fieldName, stepName, wordsOf } from '../../../../app/builder/edits.js'
import { split } from '../../../../app/builder/merge.js'
import {
  type BuilderModel,
  emailFieldsOf,
  fieldsForEmail,
  isBuilderControl,
  readModel,
  splitList,
} from '../../../../app/builder/model.js'
import type { AttributedChange } from '../../../../client/client.js'
import { list } from '../../../lib/conditions.js'
import { conditionWords, fieldWords } from '../../../lib/words.js'
import { CONTROL_NAMES } from '../state/controls.js'
import {
  decisionWords,
  everyOf,
  labelOfOutcome,
  lengthOf,
  type TargetWords,
  targetsOf,
  wayOf,
  wayWords,
} from '../workflow/facts.js'

export type ChangeGroup = 'Fields' | 'Workflow' | 'Settings'
export const GROUPS: readonly ChangeGroup[] = ['Fields', 'Workflow', 'Settings']

export interface Sentence {
  readonly key: string
  readonly group: ChangeGroup
  readonly words: string
  /** What people or other systems relied on is gone or asks for more, and what follows from it. */
  readonly breaks?: string
  readonly before?: string
  readonly after?: string
  readonly actor?: string
  /** The agent through which that person made it (AG-2). */
  readonly agent?: AttributedChange['agent']
  readonly at?: number
  /** The step it is about, to go to it. */
  readonly step?: string
}

type Definition = Readonly<Record<string, unknown>>
interface Side {
  readonly model: BuilderModel
  readonly fields: ReturnType<typeof fieldWords>
}
const EMPTY: Definition = { schemaVersion: 2, steps: [] }
const sideOf = (definition: Definition | undefined): Side => ({
  model: definition === undefined ? { ...readModel(EMPTY), steps: [] } : readModel(definition),
  fields: fieldWords(definition ?? EMPTY),
})

const TAKEOVER: Readonly<Record<string, string>> = {
  '': 'nobody else can take a claimed step',
  never: 'nobody else can take a claimed step',
  always: 'another assignee can take a claimed step at any time',
  'after-idle': 'another assignee can take a claimed step after a time without activity',
}

/** The words after "option was added to ...:" and its like: the thing that the message names. */
const namedIn = (message: string): string => /: ([^:]*)$/.exec(message)?.[1] ?? ''
const quoted = (text: string): string => `“${text}”`

export function sentencesOf(
  changes: readonly AttributedChange[],
  before: Definition | undefined,
  after: Definition | undefined,
  words: TargetWords
): readonly Sentence[] {
  const old = sideOf(before)
  const now = sideOf(after)
  const found = new Map<string, Sentence & { readonly steps: string[] }>()
  for (const change of changes) {
    const said = sentenceOf(change, old, now, words)
    if (said === undefined) continue
    const held = found.get(said.key)
    const step = split(change.path)[1]
    if (held !== undefined) {
      if (step !== undefined && !held.steps.includes(step)) held.steps.push(step)
      continue
    }
    found.set(said.key, {
      ...said,
      ...(change.actor === undefined ? {} : { actor: change.actor }),
      ...(change.agent === undefined ? {} : { agent: change.agent }),
      ...(change.at === undefined ? {} : { at: change.at }),
      steps: step === undefined ? [] : [step],
    })
  }
  const all = [...found.values()].map(({ steps: _steps, ...sentence }): Sentence => sentence)
  return all.sort((a, b) => Number(b.breaks !== undefined) - Number(a.breaks !== undefined))
}

type Said = Omit<Sentence, 'actor' | 'agent' | 'at'>

function sentenceOf(
  change: AttributedChange,
  old: Side,
  now: Side,
  words: TargetWords
): Said | undefined {
  const parts = split(change.path)
  if (parts[0] !== 'steps') return ofForm(change, parts, now)
  const stepKey = parts[1]
  if (stepKey === undefined) {
    return {
      key: 'order',
      group: 'Workflow',
      words: 'The steps have another order',
      before: old.model.steps.map(stepName).join(', '),
      after: now.model.steps.map(stepName).join(', '),
    }
  }
  const at = parts.lastIndexOf('fields')
  if (at > 1) return ofField(change, parts.slice(at + 1), old, now)
  return ofStep(change, stepKey, parts.slice(2), old, now, words)
}

function ofForm(change: AttributedChange, parts: readonly string[], now: Side): Said | undefined {
  const [name] = parts
  const text = (value: unknown): string | undefined =>
    value === undefined ? undefined : String(value)
  const both = {
    ...(change.before === undefined ? {} : { before: text(change.before) ?? '' }),
    ...(change.after === undefined ? {} : { after: text(change.after) ?? '' }),
  }
  const base = { key: change.path, group: 'Settings' as const }
  switch (name) {
    case 'schemaVersion':
      return undefined
    case 'title':
      return { ...base, words: 'Requests are named another way', ...both }
    case 'emailFields': {
      const names = (emailFieldsOf(now.model) ?? []).map((key) => {
        const field = fieldsForEmail(now.model).find((entry) => entry.key === key)
        return field === undefined ? key : fieldName(field)
      })
      return {
        ...base,
        words:
          names.length === 0
            ? 'Emails include no answers'
            : `Emails include the answers to ${names.join(', ')}`,
      }
    }
    case 'anonymous':
      return now.model.anonymous
        ? {
            ...base,
            words: 'Anyone with the link can submit it without signing in',
            breaks: 'People outside the organization can send requests.',
          }
        : {
            ...base,
            words: 'Only people who sign in can submit it',
            breaks: 'The public link stops working.',
          }
    case 'undoHours':
      return {
        ...base,
        words:
          now.model.undoHours === ''
            ? 'The time to undo a withdrawal is the default of the server'
            : `A withdrawal can be undone for ${lengthOf(Number(now.model.undoHours) * 60)}`,
      }
    case 'finalStep': {
      const step = now.model.steps.find((entry) => entry.key === now.model.finalStep)
      return {
        ...base,
        words:
          step === undefined
            ? 'Every action can be undone, whatever step is completed'
            : `Nothing can be undone after ${stepName(step)}`,
      }
    }
    default:
      return { ...base, words: `${wordsOf(name ?? 'form')} changed`, ...both }
  }
}

function ofField(
  change: AttributedChange,
  parts: readonly string[],
  old: Side,
  now: Side
): Said | undefined {
  const [key, part] = parts
  const group = 'Fields' as const
  if (key === undefined) {
    return { key: 'fields order', group, words: 'The fields have another order' }
  }
  const label = quoted((now.fields.get(key) ?? old.fields.get(key))?.label ?? wordsOf(key))
  const base = { key: `field ${key} ${part ?? ''} ${namedIn(change.message)}`, group }
  const sideField = (side: Side) =>
    side.model.steps.flatMap((step) => step.fields).find((field) => field.key === key)
  if (part === undefined) {
    // A step that shows the field too, or no longer, is no new field.
    if (/\bremoved\b/.test(change.message)) {
      const gone = now.fields.get(key) === undefined
      return gone
        ? {
            ...base,
            words: `${label} is removed`,
            breaks: 'Exports and connections that read it find nothing.',
          }
        : undefined
    }
    if (old.fields.get(key) !== undefined) return undefined
    const required = sideField(now)?.required === true
    return {
      ...base,
      words: `${label} is new${required ? ' and required' : ''}`,
      ...(required && now.model.steps[0]?.fields.some((field) => field.key === key)
        ? { breaks: 'Requests made by the API must send it, and drafts need an answer.' }
        : {}),
    }
  }
  const value = (raw: unknown): string => (raw === undefined ? 'Not set' : String(raw))
  switch (part) {
    case 'label':
      return {
        ...base,
        words: `${quoted(value(change.before ?? wordsOf(key)))} is now called ${label}`,
      }
    case 'control': {
      const name = (raw: unknown): string =>
        isBuilderControl(raw) ? CONTROL_NAMES[raw] : value(raw)
      return {
        ...base,
        words: `${label} is now of the type ${name(change.after)}`,
        before: name(change.before),
        after: name(change.after),
        breaks: 'Answers of the old type do not fit any more.',
      }
    }
    case 'required':
      return sideField(now)?.required === true
        ? {
            ...base,
            words: `${label} is now required`,
            breaks: 'Drafts without an answer cannot be submitted.',
          }
        : { ...base, words: `${label} is now optional` }
    case 'options': {
      const option = namedIn(change.message)
      if (/\bremoved\b/.test(change.message)) {
        return {
          ...base,
          words: `${label} no longer offers ${quoted(option)}`,
          breaks: 'Drafts with this answer need another one.',
        }
      }
      return /\badded\b/.test(change.message)
        ? { ...base, words: `${label} also offers ${quoted(option)}` }
        : { ...base, words: `The options of ${label} have another order` }
    }
    case 'help':
      return {
        ...base,
        words: `The help text of ${label} changed`,
        before: value(change.before),
        after: value(change.after),
      }
    case 'currency':
      return {
        ...base,
        words:
          change.after === undefined
            ? `${label} has no currency`
            : `${label} is in ${value(change.after)}`,
      }
    case 'statement':
      return {
        ...base,
        words: `People who sign ${label} sign another statement`,
        before: value(change.before),
        after: value(change.after),
      }
    default:
      return { ...base, words: `${label}: ${wordsOf(part).toLowerCase()} changed` }
  }
}

function ofStep(
  change: AttributedChange,
  key: string,
  parts: readonly string[],
  old: Side,
  now: Side,
  words: TargetWords
): Said | undefined {
  const [part, detail] = parts
  const index = now.model.steps.findIndex((step) => step.key === key)
  const step = now.model.steps[index]
  const held = old.model.steps.find((entry) => entry.key === key)
  const name = stepName(step ?? held ?? { key })
  const base = {
    key: `${change.path} ${namedIn(change.message)}`,
    group: 'Workflow' as const,
    ...(step === undefined ? {} : { step: key }),
  }
  const who = (side: typeof step): string =>
    list(side === undefined ? [] : targetsOf(side).map(words), 'or')
  const late = (text: string): string =>
    text === '' ? 'Nobody' : list(text.split(',').map((target) => words(target.trim())))
  if (part === undefined) {
    if (step === undefined) {
      return {
        ...base,
        words: `${name} is removed`,
        breaks: 'New requests are no longer decided there.',
      }
    }
    const before = now.model.steps[index - 1]
    const skip =
      step.skipWhen === undefined ? undefined : conditionWords(step.raw?.skipWhen, now.fields)
    return {
      ...base,
      words: [
        `${name} is a new step${before === undefined ? '' : ` after ${stepName(before)}`}, for ${who(step) || 'nobody'}`,
        ...(skip === undefined ? [] : [`It is skipped when ${skip}`]),
        ...(step.deadlineMinutes === ''
          ? []
          : [
              `It is due after ${lengthOf(Number(step.deadlineMinutes))}${step.escalationTargets === '' ? '' : `, and then also goes to ${late(step.escalationTargets)}`}`,
            ]),
      ].join('. '),
    }
  }
  if (step === undefined || held === undefined) return undefined
  const minutes = (text: string): string => (text === '' ? 'None' : lengthOf(Number(text)))
  switch (part) {
    case 'targets':
      return {
        ...base,
        words: `${name} now goes to ${who(step)}`,
        before: who(held),
        after: who(step),
      }
    case 'outcomes': {
      const outcome = namedIn(change.message)
      if (/\bremoved\b/.test(change.message)) {
        return {
          ...base,
          words: `${name} no longer offers ${quoted(labelOfOutcome(step ?? held, outcome))}`,
          breaks: 'Systems that choose this outcome are refused.',
        }
      }
      return /\badded\b/.test(change.message)
        ? {
            ...base,
            words: `${name} also offers ${quoted(labelOfOutcome(step ?? held, outcome))}: ${wayWords(now.model, wayOf(now.model, index, outcome)).toLowerCase()}`,
          }
        : { ...base, words: `The outcomes of ${name} have another order` }
    }
    case 'transitions': {
      const at = old.model.steps.indexOf(held)
      const to = wayWords(now.model, wayOf(now.model, index, detail ?? ''))
      const from = wayWords(old.model, wayOf(old.model, at, detail ?? ''))
      const verb = quoted(labelOfOutcome(step, detail ?? ''))
      if (to === from) {
        const asks = step.transitions[detail ?? '']?.comment === 'required'
        return {
          ...base,
          words: `${verb} in ${name} ${asks ? 'now requires a comment' : 'no longer requires a comment'}`,
        }
      }
      return { ...base, words: `${verb} in ${name} now leads to: ${to}`, before: from, after: to }
    }
    case 'skipWhen': {
      const said = (side: Side, entry: typeof step): string =>
        entry.skipWhen === undefined ? 'Never' : conditionWords(entry.raw?.skipWhen, side.fields)
      return {
        ...base,
        words:
          step.skipWhen === undefined
            ? `${name} is never skipped any more`
            : `${name} is now skipped when ${said(now, step)}`,
        before: said(old, held),
        after: said(now, step),
      }
    }
    case 'completion':
      return {
        ...base,
        words: `${name}: ${decisionWords(step).toLowerCase()}`,
        before: decisionWords(held),
        after: decisionWords(step),
      }
    case 'deadlineMinutes':
      return {
        ...base,
        words:
          step.deadlineMinutes === ''
            ? `${name} has no due time any more`
            : `${name} is now due after ${minutes(step.deadlineMinutes)}`,
        before: minutes(held.deadlineMinutes),
        after: minutes(step.deadlineMinutes),
      }
    case 'reminderMinutes':
      return {
        ...base,
        words:
          step.reminderMinutes === ''
            ? `${name} sends no reminder any more`
            : `${name} now sends a reminder every ${everyOf(Number(step.reminderMinutes))}`,
        before: minutes(held.reminderMinutes),
        after: minutes(step.reminderMinutes),
      }
    case 'escalationTargets':
      return {
        ...base,
        words:
          step.escalationTargets === ''
            ? `Nobody is added any more when ${name} is late`
            : `When ${name} is late, it also goes to ${late(step.escalationTargets)}`,
        before: late(held.escalationTargets),
        after: late(step.escalationTargets),
      }
    case 'takeover':
    case 'idleMinutes':
      return {
        ...base,
        key: `${key} takeover`,
        words: `${name}: ${TAKEOVER[step.takeover] ?? 'take over changed'}`,
      }
    case 'commentReaders':
      return {
        ...base,
        words:
          step.commentReaders === ''
            ? `Everybody on the request reads the comments of ${name}`
            : `Only the people who decide read the comments of ${name}`,
      }
    case 'label':
      return { ...base, words: `${quoted(stepName(held))} is now called ${quoted(name)}` }
    case 'outcomeLabels':
      return {
        ...base,
        words: `Outcomes of ${name} have other names`,
        before: list(splitList(held.outcomes).map((outcome) => labelOfOutcome(held, outcome))),
        after: list(splitList(step.outcomes).map((outcome) => labelOfOutcome(step, outcome))),
      }
    case 'calls':
      return { ...base, words: `The connection calls of ${name} changed` }
    case 'rules':
      return { ...base, group: 'Fields', words: `The conditions of the fields in ${name} changed` }
    case 'visible':
    case 'editable':
      return {
        ...base,
        group: 'Fields',
        key: `${key} access`,
        words: `${name} shows or changes other fields`,
      }
    case 'sections':
    case 'fields': {
      if (/order/.test(change.message))
        return {
          ...base,
          group: 'Fields',
          key: 'fields order',
          words: 'The fields have another order',
        }
      const section = quoted(wordsOf(detail ?? ''))
      if (parts.length > 2)
        return {
          ...base,
          group: 'Fields',
          key: `section ${detail} ${parts[2]}`,
          words: `The section ${section} opens another way`,
        }
      const isGone = /\bremoved\b/.test(change.message)
      const shows = (side: Side): boolean =>
        side.model.steps.some((entry) => entry.sections.some((held) => held.key === detail))
      // A step that shows a section of another one is no new section.
      if (isGone ? shows(now) : shows(old)) return undefined
      return {
        ...base,
        group: 'Fields',
        key: `section ${detail}`,
        words: `The section ${section} is ${isGone ? 'removed' : 'new'}`,
        ...(isGone ? { breaks: 'Exports and connections that read its fields find nothing.' } : {}),
      }
    }
    default:
      return { ...base, words: `${name}: ${wordsOf(part).toLowerCase()} changed` }
  }
}

/** A definition as the text that people compare. */
export const sourceText = (definition: Definition | undefined): string =>
  definition === undefined ? '' : `${JSON.stringify(definition, null, 2)}\n`
