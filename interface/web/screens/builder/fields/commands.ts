// What one can do on the Fields tab. A button, a menu, a key and a drop call
// the same command, so each works without the other (A5).

import { createContext, useContext } from 'react'
import {
  addField,
  copyFields,
  fieldName,
  fieldOf,
  fieldsInOrder,
  moveField,
  pasteFields,
  placeField,
  readCopied,
  stepName,
  stepOf,
} from '../../../../app/builder/edits.js'
import type { BuilderControl, BuilderField, BuilderStep } from '../../../../app/builder/model.js'
import { count } from '../../../lib/words.js'
import type { Builder } from '../state/builder.js'
import { placeOf } from '../state/places.js'
import {
  addSection,
  fieldsInSection,
  inOrder,
  placeFields,
  placeSection,
  removeSection,
  renameSection,
  sectionName,
  toggleRequired,
} from '../state/sections.js'
import { dropField, renameEverywhere, setAccess, token } from '../state/shared.js'
import { showsAll, showTo } from './follow.js'

/** Where a new or a moved field goes: into a section, before a field or at its end. */
export interface Spot {
  readonly section: string
  readonly before?: string | undefined
}

/** What the canvas edits in place now. */
export type Editing = { readonly kind: 'field' | 'section'; readonly key: string } | undefined

export interface Commands {
  readonly add: (control: BuilderControl, spot?: Spot) => void
  readonly addSection: (after?: string) => void
  readonly paste: (text: string) => boolean
  readonly copied: () => string
  readonly duplicate: () => void
  readonly remove: () => void
  readonly move: (by: -1 | 1) => void
  readonly place: (keys: readonly string[], spot: Spot) => void
  readonly placeSection: (key: string, before?: string) => void
  readonly required: () => void
  readonly pick: (
    key: string,
    how?: { readonly toggle?: boolean; readonly range?: boolean }
  ) => void
  readonly step: (by: -1 | 1) => void
  readonly edit: (what: Editing) => void
  /** Name a new field after its label, once the person is done with it. */
  readonly settle: (key: string) => void
  readonly renameSection: (key: string, text: string) => void
  readonly removeSection: (key: string, withFields: boolean) => void
}

export function commandsOf(
  builder: Builder,
  setEditing: (what: Editing) => void,
  focus: (key: string) => void
): Commands {
  const { step, fields } = builder
  const change = (name: string, act: (step: BuilderStep) => void): void =>
    builder.edit(`${placeOf(step.key)} ${name}`, (model) => {
      const held = stepOf(model, step.key)
      if (held !== undefined) act(held)
    })
  const select = (keys: readonly string[]): void => builder.select(step.key, keys)
  const last = fields.at(-1)
  /** After what is selected, else at the end. */
  const here = (): Spot => {
    const at = last === undefined ? undefined : fieldOf(step, last)
    if (at !== undefined) return after(step, at)
    return { section: builder.section ?? step.sections.at(-1)?.key ?? '' }
  }
  return {
    add: (control, spot = here()) => {
      let key = ''
      builder.edit(`${placeOf(step.key)} add ${token()}`, (model) => {
        const later = showsAll(model, step.key)
        key = addField(model, step.key, control, token())
        const held = stepOf(model, step.key)
        if (held === undefined) return
        placeField(held, key, spot.section, spot.before)
        if (control === 'static') setAccess(model, step.key, key, 'read')
        showTo(model, later, [key])
      })
      select([key])
      setEditing({ kind: 'field', key })
    },
    addSection: (behind) => {
      let key = ''
      const from = last === undefined ? undefined : fieldOf(step, last)?.section
      change('sections', (held) => {
        key = addSection(held, behind ?? builder.section ?? from)
      })
      builder.selectSection(key)
      setEditing({ kind: 'section', key })
    },
    paste: (text) => {
      const found = readCopied(text)
      if (found.length === 0) return false
      let keys: readonly string[] = []
      builder.edit(`${placeOf(step.key)} paste ${token()}`, (model) => {
        const later = showsAll(model, step.key)
        keys = pasteFields(model, step.key, found, last)
        showTo(model, later, keys)
      })
      select(keys)
      builder.say(`Pasted ${nameAll(found)}`, { undo: true })
      return true
    },
    copied: () => (fields.length === 0 ? '' : copyFields(step, fields)),
    duplicate: () => {
      if (fields.length === 0) return
      const chosen = inOrder(step, fields)
      let keys: readonly string[] = []
      builder.edit(`${placeOf(step.key)} duplicate ${token()}`, (model) => {
        const later = showsAll(model, step.key)
        const copies = readCopied(copyFields(step, fields))
        keys = pasteFields(model, step.key, copies, chosen.at(-1)?.key)
        showTo(model, later, keys)
      })
      select(keys)
      const [only] = keys
      if (only !== undefined) focus(only)
    },
    remove: () => {
      if (fields.length === 0) return
      const chosen = inOrder(step, fields)
      const order = fieldsInOrder(step)
      const at = order.findIndex((field) => field.key === chosen.at(-1)?.key)
      const next =
        order.slice(at + 1).find((field) => !fields.includes(field.key)) ??
        order.slice(0, at).findLast((field) => !fields.includes(field.key))
      builder.edit(`${placeOf(step.key)} remove ${token()}`, (model) => {
        for (const field of chosen) dropField(model, step.key, field.key)
      })
      select(next === undefined ? [] : [next.key])
      if (next !== undefined) focus(next.key)
      builder.say(`Removed ${nameAll(chosen)}`, { undo: true })
    },
    move: (by) => {
      if (fields.length === 0) {
        const { section } = builder
        if (section === undefined) return
        const keys = step.sections.map((entry) => entry.key)
        const at = keys.indexOf(section)
        if (keys[at + by] === undefined) return
        change('sections', (held) => placeSection(held, section, keys[by === -1 ? at - 1 : at + 2]))
        return
      }
      const chosen = inOrder(step, fields).map((field) => field.key)
      change('order', (held) => {
        for (const key of by === -1 ? chosen : chosen.reverse()) moveField(held, key, by)
      })
      const [first] = chosen
      if (first !== undefined) focus(first)
    },
    place: (keys, spot) => {
      change('order', (held) => placeFields(held, keys, spot.section, spot.before))
      select(keys)
    },
    placeSection: (key, before) => change('sections', (held) => placeSection(held, key, before)),
    required: () => {
      if (fields.length > 0) change('required', (held) => toggleRequired(held, fields))
    },
    pick: (key, how = {}) => {
      if (how.toggle === true) {
        select(fields.includes(key) ? fields.filter((entry) => entry !== key) : [...fields, key])
      } else if (how.range === true && fields[0] !== undefined) {
        const order = fieldsInOrder(step).map((field) => field.key)
        const [from, to] = [order.indexOf(fields[0]), order.indexOf(key)]
        const range = order.slice(Math.min(from, to), Math.max(from, to) + 1)
        // The first one stays the anchor, and the pressed one is the last.
        select([fields[0], ...range.filter((entry) => entry !== fields[0] && entry !== key), key])
      } else select([key])
    },
    step: (by) => {
      const order = fieldsInOrder(step)
      const at = order.findIndex((field) => field.key === last)
      const next = order[at === -1 ? (by === 1 ? 0 : order.length - 1) : at + by]
      if (next === undefined) return
      select([next.key])
      focus(next.key)
    },
    edit: setEditing,
    settle: (key) => {
      const field = fieldOf(step, key)
      if (field === undefined || !/^field_[a-z0-9]{6}$/.test(key) || field.label.trim() === '')
        return
      builder.edit(`${placeOf(step.key, key)}/label`, (model) => [
        key,
        renameEverywhere(model, key, field.label.toLowerCase()),
      ])
    },
    renameSection: (key, text) => {
      let next = key
      change(`section ${key}`, (held) => {
        next = renameSection(held, key, text)
      })
      if (builder.section === key) builder.selectSection(next)
    },
    removeSection: (key, withFields) => {
      const inside = fieldsInSection(step, key)
      const name = sectionName(step.sections.find((entry) => entry.key === key) ?? { key })
      builder.edit(`${placeOf(step.key)} remove ${token()}`, (model) => {
        if (withFields) for (const field of inside) dropField(model, step.key, field.key)
        const held = stepOf(model, step.key)
        if (held !== undefined) removeSection(held, key, withFields)
      })
      builder.selectSection(undefined)
      builder.say(
        withFields && inside.length > 0
          ? `Removed ${name} with ${count(inside.length, 'field')}`
          : `Removed ${name}`,
        { undo: true }
      )
    },
  }
}

function after(step: BuilderStep, field: BuilderField): Spot {
  const order = fieldsInOrder(step)
  const next = order[order.indexOf(field) + 1]
  return {
    section: field.section,
    before: next !== undefined && next.section === field.section ? next.key : undefined,
  }
}

/** "Amount", or "3 fields". */
export function nameAll(fields: readonly BuilderField[]): string {
  const [only] = fields
  return fields.length === 1 && only !== undefined ? fieldName(only) : count(fields.length, 'field')
}

/** "Step 2 of 6: Manager". */
export const stepLine = (builder: Builder): string =>
  `Step ${builder.stepIndex + 1} of ${builder.model.steps.length}: ${stepName(builder.step)}`

interface FieldsTab {
  readonly commands: Commands
  readonly editing: Editing
}
export const FieldsContext = createContext<FieldsTab | undefined>(undefined)
export function useFieldsTab(): FieldsTab {
  const value = useContext(FieldsContext)
  if (value === undefined) throw new Error('useFieldsTab outside the Fields tab')
  return value
}
