// Issue #294, DF-1, A5: the commands that act on what is selected, and their
// keys. A button and a key call the same command, so each works without the
// other. The keys are plain letters, and they wait while a person types.

import { dialog, toast } from '../ui.js'
import { el, isHalfTyped } from './dom.js'
import {
  copyFields,
  copyStep,
  fieldName,
  fieldOf,
  fieldsInOrder,
  moveField,
  pasteFields,
  readCopied,
  removeField,
  stepName,
  stepOf,
} from './edits.js'
import type { BuilderField, BuilderStep } from './model.js'
import { type Builder, placeOf } from './state.js'
import { moveBy } from './strip.js'

function selected(builder: Builder): {
  readonly step: BuilderStep | undefined
  readonly field: BuilderField | undefined
} {
  const step = stepOf(builder.model, builder.step)
  return { step, field: builder.field === undefined ? undefined : fieldOf(step, builder.field) }
}

/** Put fields into the step on the canvas and select the last one. */
function insert(builder: Builder, fields: readonly BuilderField[], after?: string): void {
  let keys: readonly string[] = []
  builder.edit(`paste ${fields.map((field) => field.key).join(' ')}`, (model) => {
    keys = pasteFields(model, builder.step, fields, after)
  })
  const last = keys.at(-1)
  if (last === undefined) return
  builder.focus = `${placeOf(builder.step, last)}`
  builder.select(builder.step, last, 'field')
}

export function duplicateField(builder: Builder): void {
  const { step, field } = selected(builder)
  if (step === undefined || field === undefined) return
  insert(builder, readCopied(copyFields(step, [field.key])), field.key)
}

export function duplicateStep(builder: Builder): void {
  const { step } = selected(builder)
  if (step === undefined) return
  let key = ''
  builder.edit(`copy step ${step.key}`, (model) => {
    key = copyStep(model, step.key)
  })
  builder.select(key, undefined, 'step')
  builder.message = `Copied “${stepName(step)}”. The copy has questions of its own.`
  builder.render()
}

export function deleteField(builder: Builder): void {
  const { step, field } = selected(builder)
  if (step === undefined || field === undefined) return
  const name = fieldName(field)
  builder.field = undefined
  builder.sheet = false
  builder.edit(`remove ${field.key}`, (model) => {
    const held = stepOf(model, step.key)
    if (held !== undefined) removeField(held, field.key)
  })
  toast(`Removed “${name}”.`, { action: { label: 'Undo', run: builder.undo } })
}

/** The keys of the builder, as the list of them shows them. */
const KEYS: readonly (readonly [string, string])[] = [
  ['A', 'Add a field'],
  ['↑ ↓', 'Select the field above or below'],
  ['Enter', 'Write the question of the selected field'],
  ['Alt ↑ ↓', 'Move the selected field'],
  ['R', 'Make it required, or not'],
  ['D', 'Duplicate the field'],
  ['Ctrl C, Ctrl V', 'Copy a field, paste it in any step or form'],
  ['Delete', 'Remove the field'],
  ['[ ]', 'Go to the step before or after'],
  ['Alt ← →', 'Move the step'],
  ['P', 'Preview as another person'],
  ['Ctrl Z, Ctrl Shift Z', 'Undo, redo'],
  ['Ctrl S', 'Save now'],
  ['Esc', 'Close what is open, or leave the field'],
  ['?', 'This list'],
]

export async function showKeys(): Promise<void> {
  await dialog({
    title: 'Keyboard',
    body: el(
      'dl',
      { class: 'b-keys', dataset: { keys: '' } },
      KEYS.map(([key, words]) => [el('dt', {}, el('kbd', {}, key)), el('dd', {}, words)])
    ),
    actions: [{ label: 'Close', kind: 'quiet' }],
  })
}

const TYPED = 'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable]'

/** Run the command of a key. Answers whether the key was one. */
export function onKey(builder: Builder, event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : document.body
  if (target !== document.body && !builder.root.contains(target)) return false
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (key === 's') {
      if (target instanceof HTMLElement && target.matches(TYPED)) target.blur()
      void builder.sync.flush().then(() => builder.render())
      return true
    }
    if (key !== 'z' && key !== 'y') return false
    // The browser undoes words that are not in the draft yet.
    if (isHalfTyped(target)) return false
    if (key === 'y' || event.shiftKey) builder.redo()
    else builder.undo()
    return true
  }
  if (event.ctrlKey || event.metaKey) return false
  if (key === 'Escape') return stepBack(builder, target)
  if (target.matches(TYPED)) return false
  return builder.build ? edit(builder, event, key, target) : look(builder, key)
}

function stepBack(builder: Builder, target: Element): boolean {
  if (target instanceof HTMLElement && target.matches(TYPED)) target.blur()
  else if (builder.more) builder.more = false
  else if (builder.palette) builder.palette = false
  else if (builder.preview !== undefined) builder.preview = undefined
  else if (builder.dry.open) builder.dry.open = false
  else if (builder.sheet) builder.sheet = false
  else if (builder.field !== undefined) builder.field = undefined
  else return false
  builder.render()
  return true
}

/** The keys that change nothing, for a person who may only read and word the form. */
function look(builder: Builder, key: string): boolean {
  const { step, field } = selected(builder)
  if (step === undefined) return false
  if (key === '?') void showKeys()
  else if (key === 'p') {
    builder.preview = builder.preview === undefined ? '' : undefined
    builder.render()
  } else if (key === '[' || key === ']') {
    const at = builder.model.steps.indexOf(step) + (key === '[' ? -1 : 1)
    const next = builder.model.steps[at]
    if (next !== undefined) builder.select(next.key, undefined, 'step')
  } else if (key === 'ArrowUp' || key === 'ArrowDown') {
    const order = fieldsInOrder(step)
    const at = field === undefined ? -1 : order.indexOf(field)
    const next = order[key === 'ArrowDown' ? at + 1 : Math.max(0, at - 1)]
    if (next === undefined) return at !== -1
    builder.focus = `${placeOf(step.key, next.key)}`
    builder.select(step.key, next.key, 'field')
  } else return false
  return true
}

function edit(builder: Builder, event: KeyboardEvent, key: string, target: Element): boolean {
  const { step, field } = selected(builder)
  if (step === undefined) return false
  if (event.altKey) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      moveBy(builder, step.key, key === 'ArrowLeft' ? -1 : 1, `sheet/${step.key}`)
      return true
    }
    if (field === undefined || (key !== 'ArrowUp' && key !== 'ArrowDown')) return false
    builder.focus = `${placeOf(step.key, field.key)}`
    builder.edit(`move ${field.key}`, (model) => {
      const held = stepOf(model, step.key)
      if (held !== undefined) moveField(held, field.key, key === 'ArrowUp' ? -1 : 1)
    })
    return true
  }
  // Enter presses a button that has the focus.
  const row = target === document.body || target.matches('[data-field-index]')
  if (key === 'a') {
    builder.palette = true
    builder.focus = 'palette'
    builder.render()
    return true
  }
  if (field !== undefined) {
    if (key === 'd') duplicateField(builder)
    else if (key === 'r' && field.control !== 'static')
      builder.edit(`${placeOf(step.key, field.key)}/required`, (model) => {
        const held = fieldOf(stepOf(model, step.key), field.key)
        if (held !== undefined) held.required = !held.required
      })
    else if (key === 'Delete' || key === 'Backspace') deleteField(builder)
    else if (key === 'Enter' && row) {
      builder.focus = `${placeOf(step.key, field.key)}/label`
      builder.render()
    } else return look(builder, key)
    return true
  }
  return look(builder, key)
}

/** Copy the selected field, unless the person copies words. */
export function onCopy(builder: Builder, event: ClipboardEvent): void {
  const { step, field } = selected(builder)
  if (step === undefined || field === undefined || busy(builder, event)) return
  if ((document.getSelection()?.toString() ?? '') !== '') return
  event.clipboardData?.setData('text/plain', copyFields(step, [field.key]))
  event.preventDefault()
  toast(`Copied “${fieldName(field)}”. Paste it in any step or form.`)
}

export function onPaste(builder: Builder, event: ClipboardEvent): void {
  if (!builder.build || busy(builder, event)) return
  const fields = readCopied(event.clipboardData?.getData('text/plain') ?? '')
  if (fields.length === 0) return
  event.preventDefault()
  insert(builder, fields, builder.field)
}

/** Whether the event belongs to an input or to another part of the page. */
function busy(builder: Builder, event: Event): boolean {
  const target = event.target instanceof Element ? event.target : document.body
  return target.matches(TYPED) || (target !== document.body && !builder.root.contains(target))
}
