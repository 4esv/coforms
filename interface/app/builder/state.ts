// Issue #294, DF-3, A1, A4: what the builder holds between two renders, and
// the few small parts every panel uses. The draft itself lives in sync.ts;
// `model` is read from it before each render and never edited in place.

import type { DryRunResult } from '../../client/client.js'
import type { Mode, Present } from '../realtime.js'
import { avatar, type Child } from '../ui.js'
import { el, press } from './dom.js'
import { fieldLabels, fieldName, fieldOf, stepName, stepOf, wordsOf } from './edits.js'
import { atConflict, type Conflict, isRecord, split } from './merge.js'
import {
  type BuilderModel,
  type BuilderStep,
  conditionOf,
  conditionText,
  targetsOfStep,
} from './model.js'
import { nameOfPart } from './parts.js'
import type { Sync } from './sync.js'

export type PanelTab = 'field' | 'step' | 'flow'

/** One thing a target can name, with the words that show it. */
export type Choice = { readonly target: string; readonly name: string }

/** Who a step can go to, as far as this person may read the directory. */
export type Directory = {
  readonly users: readonly Choice[]
  readonly groups: readonly Choice[]
  readonly teams: readonly Choice[]
}

/** What the dry-run panel holds between renders: its inputs, and the last answer or refusal. */
export type DryRunPanel = {
  open: boolean
  readonly data: Map<string, string>
  version: string
  as: string
  advance: string
  result: DryRunResult | undefined
  error: string | undefined
}

export type Builder = {
  readonly slug: string
  readonly actor: string
  readonly clock: () => number
  readonly root: HTMLElement
  readonly sync: Sync
  model: BuilderModel
  title: string
  /** The step on the canvas, the selected field of it, and what the side panel shows. */
  step: string
  field: string | undefined
  tab: PanelTab
  /** Whether the side panel is up on a phone, where it is a sheet. */
  sheet: boolean
  palette: boolean
  /** Whether this person may change the shape of the flow (DF-5). */
  build: boolean
  starters: string[]
  /** The checked state of one outcome grant; absent means checked. */
  readonly grants: Map<string, boolean>
  publishedVersion: number | undefined
  readonly dry: DryRunPanel
  /** Whether the menu of the bar is open. */
  more: boolean
  /** The person the form is shown as; empty is anyone, and absent is building. */
  preview: string | undefined
  /** The answers typed in the preview, which its rules read. */
  readonly answers: Map<string, unknown>
  /** The person whose place this screen follows (RT-2). */
  following: string | undefined
  directory: Directory
  readonly names: Map<string, string>
  /** The members of each team, by its target. */
  readonly members: Map<string, readonly string[]>
  /** The answer to the last command, until the next edit. */
  message: string
  published: string
  starterMessage: string
  /** The id a person types for a new starter: it leaves the input when they press Add. */
  starterText: string
  mode: Mode
  people: readonly Present[]
  /** Places that changed a moment ago, and who changed them. */
  readonly recent: Map<string, string>
  readonly authors: Map<string, string>
  notice: string
  /** Text that is not valid JSON yet, by the control that holds it. */
  readonly unread: Map<string, string>
  /** False once the server has dropped a completion policy it does not know (AS-7). */
  completion: boolean
  /** Where the focus goes after the next render. */
  focus: string | undefined
  /** The stable screen identity of a step or a field that was renamed here. */
  readonly identity: Map<string, string>
  /** Change the draft at one place and render; the place groups keystrokes for undo. */
  readonly edit: (place: string, mutate: (model: BuilderModel) => void, own?: boolean) => void
  readonly select: (step: string, field?: string, tab?: PanelTab) => void
  readonly render: (mine?: boolean) => void
  readonly undo: () => void
  readonly redo: () => void
  readonly canUndo: () => boolean
  readonly canRedo: () => boolean
}

/** The name of a step or a field on every screen: what presence and the pointer carry. */
export function placeOf(step?: string, field?: string): string {
  if (step === undefined) return 'flow'
  return field === undefined ? `step:${step}` : `step:${step}/field:${field}`
}

/** The place on the screen that shows a path of the definition. */
export function placeOfPath(path: string): string {
  const parts = split(path)
  if (parts[0] !== 'steps' || parts[1] === undefined) return 'flow'
  const at = parts.indexOf('fields')
  return placeOf(parts[1], at === -1 ? undefined : parts[at + 1])
}

/** The step and the field a place names. */
export function partsOf(place: string): { readonly step?: string; readonly field?: string } {
  const match = /^step:([^/]+)(?:\/field:([^/]+))?/.exec(place)
  return {
    ...(match?.[1] === undefined ? {} : { step: match[1] }),
    ...(match?.[2] === undefined ? {} : { field: match[2] }),
  }
}

/** A place in words: "Summary", "Chair review" or "Form settings". */
export function placeName(builder: Builder, place: string): string {
  const { step, field } = partsOf(place)
  if (step === undefined) return 'the form settings'
  const held = stepOf(builder.model, step)
  if (field === undefined) return held === undefined ? wordsOf(step) : stepName(held)
  const entry = fieldOf(held, field)
  return entry === undefined ? wordsOf(field) : fieldName(entry)
}

/** The name of a principal as well as this person may know it. */
export function nameOf(builder: Builder, principal: string): string {
  const bare = principal.replace(/^user:/, '')
  if (bare === builder.actor) return 'You'
  return (
    builder.names.get(bare) ??
    builder.people.find((person) => person.id === bare)?.displayName ??
    bare.replace(/^(group|team):/, '')
  )
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i

/** One target in words (AS-1). */
export function targetWords(builder: Builder, target: string): string {
  if (target === 'starter') return 'The person who starts it'
  if (target.startsWith('field:')) {
    const key = target.slice('field:'.length)
    return `The person in “${fieldLabels(builder.model).get(key) ?? key}”`
  }
  if (target.startsWith('manager-of:')) {
    const who = target.slice('manager-of:'.length)
    return who === 'starter' ? 'The starter’s manager' : `The manager of ${nameOf(builder, who)}`
  }
  if (target.startsWith('group:')) return `${nameOf(builder, target)} (group)`
  if (target.startsWith('team:')) return `${wordsOf(nameOf(builder, target))} (team)`
  const name = nameOf(builder, target)
  // Someone the directory does not show to this person.
  return UUID.test(name) ? `Person ${name.slice(0, 6)}` : name
}

/** Who acts on a step, in words. */
export function whoActs(builder: Builder, step: BuilderStep): string {
  const targets = targetsOfStep(step)
  if (targets.length === 0) return 'Nobody yet'
  return targets.map((target) => targetWords(builder, target)).join(', ')
}

/** The completion policy in words (AS-7); empty for the first person who decides. */
export function completionWords(step: BuilderStep): string {
  if (step.parts.length > 0) return `${step.parts.map(nameOfPart).join(', ')} decide side by side`
  if (step.completion === 'all') return 'Everyone must decide'
  return step.completion === '' ? '' : `${step.completion} must decide`
}

/** The conflicts whose place is exactly this one. */
export function conflictsAt(builder: Builder, place: string): readonly Conflict[] {
  return builder.sync.conflicts().filter((conflict) => placeOfPath(conflict.path) === place)
}

const PARTS: Readonly<Record<string, string>> = {
  label: 'Label',
  control: 'Type',
  options: 'Options',
  statement: 'Statement',
  required: 'Required',
  targets: 'Who acts',
  outcomes: 'Answers',
  skipWhen: 'Skip condition',
  calls: 'What it sends',
  optionsFrom: 'Where the options come from',
  completion: 'Who must decide',
  rules: 'Rules',
  transitions: 'Where the answers lead',
  steps: 'Order of the steps',
  fields: 'Order of the fields',
  sections: 'Sections',
  reminderMinutes: 'Reminder',
  deadlineMinutes: 'Deadline',
  escalationTargets: 'Who is told at the deadline',
  takeover: 'Takeover',
  idleMinutes: 'Idle period',
  commentReaders: 'Who reads the comments',
  undoHours: 'Undo period',
  finalStep: 'Final step',
  anonymous: 'Open without signing in',
}

/** What a path changes, in one or two words. */
export function partName(path: string): string {
  return PARTS[split(path).at(-1) ?? ''] ?? ''
}

/** A value of the definition as a person reads it. */
export function valueWords(builder: Builder, path: string, value: unknown): string {
  if (value === undefined) return partName(path) === '' ? 'Removed' : 'Not set'
  if (value === true) return 'Yes'
  if (value === false) return 'No'
  if (typeof value !== 'object' || value === null) return String(value)
  const last = split(path).at(-1)
  if (last === 'skipWhen') return conditionText(conditionOf(value), fieldLabels(builder.model))
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (!isRecord(entry)) return wordsOf(String(entry))
        const [first] = Object.entries(entry)
        const [kind, name] = first ?? ['', '']
        if (last === 'targets' || last === 'escalationTargets')
          return targetWords(builder, kind === 'starter' ? 'starter' : `${kind}:${String(name)}`)
        return typeof entry.key === 'string' ? wordsOf(entry.key) : JSON.stringify(entry)
      })
      .join(', ')
  }
  const key = (value as Record<string, unknown>).key
  const label = (value as Record<string, unknown>).label
  if (typeof label === 'string') return `Kept as “${label}”`
  return typeof key === 'string' ? 'Kept' : JSON.stringify(value)
}

/** A conflict where it happened: both values, and one choice. Nothing else waits for it (A1). */
export function conflictBoxes(builder: Builder, place: string): Child {
  return conflictsAt(builder, place).map((conflict) => {
    const author = builder.authors.get(place) ?? 'Someone else'
    const part = partName(conflict.path)
    // Who decides on a step is its parts, or its own people (WF-6).
    const people = (value: unknown): unknown => {
      if (conflict.together === undefined || !isRecord(value)) return value
      if (!Array.isArray(value.parts)) return value.targets
      return value.parts.filter(isRecord).map((entry) => entry.label ?? entry.key)
    }
    const side = (who: string, value: unknown, choice: 'mine' | 'theirs', label: string) =>
      el(
        'div',
        { class: 'b-side' },
        el('span', { class: 'small muted' }, who),
        el('span', { class: 'b-side-value' }, valueWords(builder, conflict.path, people(value))),
        press({
          label,
          dataset: { [choice === 'mine' ? 'keepMine' : 'takeTheirs']: conflict.path },
          onClick: () => builder.sync.resolve(conflict.path, choice),
        })
      )
    const mine =
      conflict.order === true
        ? (conflict.mine as readonly string[])
        : atConflict(builder.sync.view(), conflict)
    return el(
      'div',
      {
        class: 'b-conflict',
        key: `conflict ${conflict.path}`,
        role: 'group',
        dataset: { conflict: conflict.path },
        aria: { label: `Two versions of ${part === '' ? placeName(builder, place) : part}` },
      },
      el(
        'p',
        { class: 'b-conflict-title' },
        `You and ${author} both changed ${part === '' ? 'this' : `“${part}”`}`
      ),
      el(
        'div',
        { class: 'b-sides' },
        side('Yours', mine, 'mine', 'Keep yours'),
        side(author, conflict.theirs, 'theirs', 'Use theirs')
      )
    )
  })
}

/** The people at a place, each with a colour and a name; `inside` counts the fields of a step too. */
export function flags(builder: Builder, place: string, inside = false): Child {
  const here = builder.people.filter((person) => {
    const at = partsOf(person.where ?? '')
    return at.step !== undefined && placeOf(at.step, inside ? undefined : at.field) === place
  })
  if (here.length === 0) return null
  return el(
    'span',
    { class: 'b-flags', key: `flags ${place}` },
    here.map((person) =>
      el(
        'span',
        {
          class: `b-flag peer-${avatarTint(person.id)}`,
          key: person.id,
          dataset: { presenceFlag: person.id },
        },
        person.displayName
      )
    )
  )
}

/** The mark of a change that arrived a moment ago, with the name of its author. */
export function glow(builder: Builder, place: string): Child {
  const author = builder.recent.get(place)
  if (author === undefined) return null
  return el('span', { class: 'b-glow-by small', key: `glow ${place}` }, `${author} changed this`)
}

/** The class of a person's colour, the one their avatar has. */
export function avatarTint(id: string): string {
  return /tint-(\d)/.exec(avatar({ id, displayName: '?' }).className)?.[1] ?? '0'
}

/** One labelled control of a panel. */
export function row(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return el(
    'label',
    { class: 'b-row' },
    el('span', { class: 'b-row-label' }, label),
    control,
    hint === undefined ? null : el('span', { class: 'hint' }, hint)
  )
}

/** One text or number input; `onInput` follows each keystroke, `onCommit` the finished text. */
export function input(options: {
  readonly value: string
  readonly where: string
  readonly dataset: Readonly<Record<string, string>>
  readonly type?: string
  readonly placeholder?: string
  readonly disabled?: boolean
  readonly class?: string
  readonly label?: string
  readonly min?: string
  /** The id of the list that suggests values. */
  readonly list?: string
  readonly onInput?: (value: string) => void
  readonly onCommit?: (value: string) => void
}): HTMLInputElement {
  const { onInput, onCommit } = options
  return el('input', {
    type: options.type ?? 'text',
    class: options.class,
    value: options.value,
    placeholder: options.placeholder ?? '',
    disabled: options.disabled === true,
    autocomplete: 'off',
    ...(options.min === undefined ? {} : { min: options.min }),
    dataset: { ...options.dataset, field: options.where },
    ...(options.list === undefined ? {} : { attributes: { list: options.list } }),
    aria: { label: options.label },
    ...(onInput === undefined ? {} : { onInput: (event) => onInput(textOf(event)) }),
    ...(onCommit === undefined ? {} : { onChange: (event) => onCommit(textOf(event)) }),
  })
}

export function select(options: {
  readonly value: string
  readonly where: string
  readonly dataset: Readonly<Record<string, string>>
  readonly choices: readonly (readonly [value: string, text: string])[]
  readonly disabled?: boolean
  readonly onPick: (value: string) => void
}): HTMLSelectElement {
  return el(
    'select',
    {
      value: options.value,
      disabled: options.disabled === true,
      dataset: { ...options.dataset, field: options.where },
      onChange: (event) => options.onPick(textOf(event)),
    },
    options.choices.map(([value, text]) => el('option', { value }, text))
  )
}

export function check(options: {
  readonly checked: boolean
  readonly label: Child
  readonly where: string
  readonly dataset: Readonly<Record<string, string>>
  readonly disabled?: boolean
  readonly onPick: (checked: boolean) => void
}): HTMLElement {
  return el(
    'label',
    { class: 'inline' },
    el('input', {
      type: 'checkbox',
      checked: options.checked,
      disabled: options.disabled === true,
      dataset: { ...options.dataset, field: options.where },
      onChange: (event) => options.onPick((event.currentTarget as HTMLInputElement).checked),
    }),
    options.label
  )
}

function textOf(event: Event): string {
  return (event.currentTarget as HTMLInputElement | HTMLSelectElement).value
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
