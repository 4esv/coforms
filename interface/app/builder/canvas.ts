// Issue #294, FM-1, FM-3: the form of the chosen step, drawn as the person who
// fills it in sees it. The words of a field are edited where they stand; its
// other settings open in the side panel. The answers are drawn, not usable.

import { controlKind } from '../form.js'
import { button, type IconName, icon, ply } from '../ui.js'
import { deleteField, duplicateField, duplicateStep } from './commands.js'
import { el, press } from './dom.js'
import { startDrag } from './drag.js'
import {
  addField,
  buttonWords,
  fieldName,
  fieldOf,
  fieldsInOrder,
  keyFrom,
  lists,
  moveField,
  outcomeWords,
  placeField,
  settleKey,
  stepName,
  stepOf,
  wordsOf,
} from './edits.js'
import {
  BUILDER_CONTROLS,
  type BuilderControl,
  type BuilderField,
  type BuilderSection,
  type BuilderStep,
  decidesTogether,
  optionList,
  splitList,
} from './model.js'
import {
  type Builder,
  check,
  conflictBoxes,
  flags,
  glow,
  input,
  placeOf,
  whoActs,
} from './state.js'
import { moveBy } from './strip.js'

/** The words of each control, in the order the palette shows them (FM-1). */
export const CONTROL_WORDS: Readonly<Record<BuilderControl, string>> = {
  text: 'Short text',
  'long-text': 'Long text',
  number: 'Number',
  money: 'Amount of money',
  date: 'Date',
  select: 'Choose from a list',
  'multi-select': 'Choose several',
  checkbox: 'Checkbox',
  radio: 'Choose one',
  'yes-no': 'Yes or no',
  email: 'Email address',
  phone: 'Phone number',
  file: 'File',
  user: 'Person',
  static: 'Text to read',
  repeating: 'Repeating rows',
  signature: 'Signature',
}

/** What an empty question asks its author for. */
const ASK = ['Write the question', 'Write the text'] as const

export function renderCanvas(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const fields = fieldsInOrder(step)
  const rowOf = (field: BuilderField): HTMLElement =>
    renderField(builder, step, field, fields.indexOf(field), fields.length)
  return el(
    'div',
    {
      class: 'b-canvas',
      key: `canvas ${builder.identity.get(placeOf(step.key)) ?? placeOf(step.key)}`,
      dataset: { place: `canvas:${step.key}` },
    },
    el(
      'div',
      { class: `b-page ${ply(index)}` },
      el(
        'header',
        { class: 'b-page-head', key: 'head' },
        el(
          'div',
          { class: 'b-page-title' },
          el('h2', {}, stepName(step)),
          el('p', { class: 'small muted' }, whoActs(builder, step))
        ),
        renderStepTools(builder, step, index)
      ),
      conflictBoxes(builder, placeOf(step.key)),
      fields.length === 0
        ? el(
            'p',
            { class: 'b-empty', key: 'no fields' },
            index === 0
              ? 'Nothing to fill in yet. Add the first question.'
              : 'This step only reads what came before and answers with a button. Add a field to ask for more.'
          )
        : null,
      step.sections.length === 0
        ? el('ol', { class: 'b-fields', key: 'fields', dataset: { fields: '' } }, fields.map(rowOf))
        : step.sections.map((section, at) =>
            renderSection(
              builder,
              step,
              section,
              at,
              fields
                .filter(
                  (field) =>
                    field.section === section.key ||
                    (at === 0 && !step.sections.some((entry) => entry.key === field.section))
                )
                .map(rowOf)
            )
          ),
      renderAdd(builder, step, index),
      el(
        'footer',
        { class: 'b-answers', key: 'answers', attributes: { inert: true } },
        splitList(step.outcomes).map((outcome, at) =>
          el(
            'div',
            { class: 'b-answer-way', key: outcome },
            button({
              label: buttonWords(builder.model, step, outcome),
              ...(at === 0 ? { kind: 'primary' as const } : {}),
            }),
            el('span', { class: 'small muted' }, outcomeWords(builder.model, step, outcome))
          )
        )
      )
    )
  )
}

/** What can be done with the whole step; a phone reaches its settings here. */
function renderStepTools(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const place = placeOf(step.key)
  const last = builder.model.steps.length - 1
  return el(
    'div',
    { class: 'b-step-tools', role: 'group', aria: { label: `Step ${stepName(step)}` } },
    press({
      label: 'Step settings',
      icon: 'settings',
      kind: 'quiet',
      class: 'b-narrow',
      dataset: { openStep: '' },
      onClick: () => {
        builder.sheet = true
        builder.select(step.key, undefined, 'step')
      },
    }),
    builder.build && last > 0
      ? press({
          label: 'Move earlier',
          icon: 'left',
          iconOnly: true,
          kind: 'quiet',
          disabled: index === 0,
          dataset: { moveStep: '-1', field: `${place}/earlier` },
          onClick: () => moveBy(builder, step.key, -1, `${place}/earlier`),
        })
      : null,
    builder.build && last > 0
      ? press({
          label: 'Move later',
          icon: 'right',
          iconOnly: true,
          kind: 'quiet',
          disabled: index === last,
          dataset: { moveStep: '1', field: `${place}/later` },
          onClick: () => moveBy(builder, step.key, 1, `${place}/later`),
        })
      : null,
    builder.build
      ? press({
          label: 'Duplicate step',
          icon: 'copy',
          iconOnly: true,
          kind: 'quiet',
          dataset: { copyStep: '' },
          onClick: () => duplicateStep(builder),
        })
      : null
  )
}

function renderAdd(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const add = (control: BuilderControl): void => {
    const token = crypto.randomUUID().replaceAll('-', '').slice(0, 6)
    let key = ''
    builder.edit(`add ${token}`, (model) => {
      key = addField(model, step.key, control, token, builder.field)
    })
    builder.palette = false
    builder.focus = `${placeOf(step.key, key)}/label`
    builder.select(step.key, key, 'field')
  }
  return el(
    'div',
    { class: 'b-add-field', key: 'add field' },
    el(
      'div',
      { class: 'b-actions' },
      press({
        label: builder.palette ? 'Close' : 'Add field',
        icon: builder.palette ? 'close' : 'plus',
        disabled: !builder.build,
        dataset: { addField: String(index) },
        onClick: () => {
          builder.palette = !builder.palette
          builder.render()
        },
      }),
      press({
        label: 'Add section',
        kind: 'quiet',
        disabled: !builder.build,
        dataset: { addSection: '' },
        onClick: () =>
          builder.edit(`add section ${step.sections.length}`, (model) => {
            const held = stepOf(model, step.key)
            if (held === undefined) return
            let number = held.sections.length + 1
            while (held.sections.some((entry) => entry.key === `section${number}`)) number += 1
            held.sections.push({ key: `section${number}`, collapsed: false })
            // A step shows flat fields or sections, so the first section takes every field.
            if (held.sections.length === 1)
              for (const field of held.fields) field.section = `section${number}`
          }),
      })
    ),
    builder.palette
      ? el(
          'ul',
          { class: 'b-palette', key: 'palette', dataset: { palette: '' } },
          BUILDER_CONTROLS.map((control, at) =>
            el(
              'li',
              { key: control },
              press({
                label: CONTROL_WORDS[control],
                dataset: { addControl: control, ...(at === 0 ? { field: 'palette' } : {}) },
                onClick: () => add(control),
              })
            )
          )
        )
      : null
  )
}

function renderSection(
  builder: Builder,
  step: BuilderStep,
  section: BuilderSection,
  index: number,
  rows: readonly HTMLElement[]
): HTMLElement {
  const where = `${placeOf(step.key)}/section:${section.key}`
  const change = (what: string, mutate: (held: BuilderStep) => void): void =>
    builder.edit(`${where}/${what}`, (model) => {
      const held = stepOf(model, step.key)
      if (held !== undefined) mutate(held)
    })
  return el(
    'section',
    {
      class: 'b-section',
      key: `section ${builder.identity.get(where) ?? section.key}`,
      dataset: { sectionIndex: String(index), name: section.key },
    },
    el(
      'header',
      { class: 'b-section-head', key: 'head' },
      input({
        value: wordsOf(section.key),
        where: `${where}/key`,
        class: 'b-inline',
        label: 'Name of the section',
        dataset: { sectionKey: '' },
        disabled: !builder.build,
        onCommit: (value) => {
          const key = keyFrom(
            value,
            step.sections.map((entry) => entry.key).filter((entry) => entry !== section.key)
          )
          if (key === '' || key === section.key || value.trim() === wordsOf(section.key))
            return builder.render()
          builder.identity.set(
            `${placeOf(step.key)}/section:${key}`,
            builder.identity.get(where) ?? section.key
          )
          change('key', (held) => {
            const entry = held.sections.find((candidate) => candidate.key === section.key)
            if (entry !== undefined) entry.key = key
            for (const field of held.fields) if (field.section === section.key) field.section = key
            for (const rule of held.rules)
              rule.targets = splitList(rule.targets)
                .map((target) => (target === `section:${section.key}` ? `section:${key}` : target))
                .join(', ')
          })
        },
      }),
      builder.build
        ? check({
            checked: section.collapsed,
            label: 'Folded at first',
            where: `${where}/collapsed`,
            dataset: { sectionCollapsed: '' },
            onPick: (on) =>
              change('collapsed', (held) => {
                const entry = held.sections.find((candidate) => candidate.key === section.key)
                if (entry !== undefined) entry.collapsed = on
              }),
          })
        : null,
      builder.build
        ? press({
            label: `Remove the section ${wordsOf(section.key)}, keep its fields`,
            icon: 'trash',
            iconOnly: true,
            kind: 'quiet',
            dataset: { removeSection: String(index) },
            onClick: () =>
              change('remove', (held) => {
                held.sections = held.sections.filter((entry) => entry.key !== section.key)
                const first = held.sections[0]?.key ?? ''
                for (const field of held.fields)
                  if (field.section === section.key) field.section = first
                for (const rule of held.rules)
                  rule.targets = splitList(rule.targets)
                    .filter((target) => target !== `section:${section.key}`)
                    .join(', ')
              }),
          })
        : null
    ),
    el('ol', { class: 'b-fields', key: 'fields', dataset: { fields: section.key } }, rows)
  )
}

function renderField(
  builder: Builder,
  step: BuilderStep,
  field: BuilderField,
  index: number,
  count: number
): HTMLElement {
  const place = placeOf(step.key, field.key)
  const selected = builder.field === field.key
  const name = fieldName(field)
  const move = (by: -1 | 1, focus: string): void => {
    builder.focus = `${place}/${focus}`
    builder.edit(`move ${field.key}`, (model) => {
      const held = stepOf(model, step.key)
      if (held !== undefined) moveField(held, field.key, by)
    })
  }
  const tool = (
    label: string,
    glyph: IconName,
    dataset: Readonly<Record<string, string>>,
    disabled: boolean,
    onClick: () => void
  ): HTMLElement =>
    press({ label, icon: glyph, iconOnly: true, kind: 'quiet', dataset, disabled, onClick })
  const hidden = !lists(step.visible, field.key)
  const staticText = field.control === 'static'
  return el(
    'li',
    {
      class: `b-field${selected ? ' is-selected' : ''}${builder.recent.has(place) ? ' is-recent' : ''}`,
      key: builder.identity.get(place) ?? place,
      dataset: { fieldIndex: String(index), name: field.key, place, field: place },
      attributes: { tabindex: '-1' },
      onClick: () => {
        if (!selected) builder.select(step.key, field.key, 'field')
      },
    },
    builder.build
      ? el(
          'button',
          {
            type: 'button',
            class: 'b-grip',
            dataset: { grip: field.key, field: `${place}/grip` },
            aria: { label: `Move ${name}. Use the arrow keys.` },
            title: 'Drag to move',
            onPointerdown: (event) =>
              startDrag(event, {
                axis: 'y',
                rows: () => [...builder.root.querySelectorAll<HTMLElement>('[data-field-index]')],
                onDrop: (key, before) =>
                  builder.edit(`move ${key}`, (model) => {
                    const held = stepOf(model, step.key)
                    if (held === undefined) return
                    const target = held.fields.find((entry) => entry.key === before)
                    const last = held.sections.at(-1)?.key ?? ''
                    placeField(held, key, target?.section ?? last, before)
                  }),
              }),
            onKeydown: (event) => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              move(event.key === 'ArrowUp' ? -1 : 1, 'grip')
            },
          },
          icon('grip')
        )
      : null,
    el(
      'div',
      { class: 'b-field-body', key: 'body' },
      el(
        'div',
        { class: 'b-field-label' },
        // The mirror gives the box the height and the width of its words, so a long
        // question wraps and the star stands beside it.
        el(
          'span',
          { class: 'b-grow', dataset: { words: field.label || ASK[staticText ? 1 : 0] } },
          el('textarea', {
            value: field.label,
            rows: 1,
            class: 'b-inline',
            placeholder: ASK[staticText ? 1 : 0],
            aria: { label: staticText ? 'Text to read' : 'Question' },
            dataset: { fieldLabel: '', field: `${place}/label` },
            onKeydown: (event) => {
              if (event.key !== 'Enter' || (event.shiftKey && staticText)) return
              event.preventDefault()
              ;(event.currentTarget as HTMLElement).blur()
            },
            onInput: (event) => {
              const { value } = event.currentTarget as HTMLTextAreaElement
              builder.edit(
                `${place}/label`,
                (model) => {
                  const held = stepOf(model, step.key)?.fields.find(
                    (entry) => entry.key === field.key
                  )
                  if (held !== undefined)
                    held.label = staticText ? value : value.replace(/\n/g, ' ')
                },
                true
              )
            },
            onChange: () => {
              if (!builder.build) return
              builder.edit(`${place}/label`, (model) => {
                const key = settleKey(model, step.key, field.key)
                if (key === field.key) return
                builder.identity.set(placeOf(step.key, key), builder.identity.get(place) ?? place)
                if (builder.field === field.key) builder.field = key
              })
            },
          })
        ),
        field.required ? el('span', { class: 'b-star', title: 'Required' }, '*') : null
      ),
      renderAnswer(field),
      hidden
        ? el('p', { class: 'small muted' }, 'Hidden at this step')
        : lists(step.editable, field.key) && !decidesTogether(step)
          ? null
          : el('p', { class: 'small muted' }, 'Shown, cannot be changed at this step'),
      conflictBoxes(builder, place)
    ),
    selected && builder.build
      ? el(
          'div',
          { class: 'b-field-tools', key: 'tools', role: 'group', aria: { label: name } },
          tool('Move up', 'up', { moveField: '-1', field: `${place}/up` }, index === 0, () =>
            move(-1, 'up')
          ),
          tool(
            'Move down',
            'down',
            { moveField: '1', field: `${place}/down` },
            index === count - 1,
            () => move(1, 'down')
          ),
          tool('Duplicate field', 'copy', { copyField: field.key }, false, () =>
            duplicateField(builder)
          ),
          press({
            label: 'Field settings',
            icon: 'settings',
            iconOnly: true,
            kind: 'quiet',
            class: 'b-narrow',
            dataset: { openField: '' },
            onClick: () => {
              builder.sheet = true
              builder.render()
            },
          }),
          field.control === 'static'
            ? null
            : press({
                label: 'Required',
                kind: 'quiet',
                pressed: field.required,
                class: 'b-toggle',
                dataset: { toggleRequired: '' },
                onClick: () =>
                  builder.edit(`${place}/required`, (model) => {
                    const held = fieldOf(stepOf(model, step.key), field.key)
                    if (held !== undefined) held.required = !held.required
                  }),
              }),
          tool('Remove field', 'trash', { removeField: String(index) }, false, () =>
            deleteField(builder)
          )
        )
      : null,
    flags(builder, place),
    glow(builder, place)
  )
}

/** The answer of a field as the form draws it, without an effect. */
function renderAnswer(field: BuilderField): HTMLElement {
  const options = optionList(field)
  const several = (type: 'checkbox' | 'radio', names: readonly string[]): HTMLElement =>
    el(
      'div',
      { class: 'b-options' },
      names.map((name) =>
        el('label', { class: 'inline' }, el('input', { type, disabled: true }), name)
      )
    )
  const draw = (): HTMLElement => {
    switch (controlKind(field.control)) {
      case 'textarea':
        return el('div', { class: 'b-blank b-blank-tall' })
      case 'select':
        return el('div', { class: 'b-blank' }, el('span', {}, options[0] ?? ''), icon('down'))
      case 'checkboxes':
        return several('checkbox', options)
      case 'radios':
        return several('radio', field.control === 'yes-no' ? ['Yes', 'No'] : options)
      case 'switch':
        return several('checkbox', ['Yes'])
      case 'date':
        return el('div', { class: 'b-blank' }, el('span', {}, 'Day, month, year'))
      case 'file':
        return el('div', { class: 'b-blank' }, el('span', {}, 'Choose a file'))
      case 'person':
        return el('div', { class: 'b-blank' }, el('span', {}, 'A person'), icon('person'))
      case 'repeating':
        return el('div', { class: 'b-blank' }, el('span', {}, 'Add a row'), icon('plus'))
      case 'signature':
        return el(
          'div',
          { class: 'b-blank b-blank-tall' },
          el('span', {}, field.statement ?? 'Sign here'),
          icon('edit')
        )
      case 'static':
        return el('div', {})
      default:
        return el('div', { class: 'b-blank' })
    }
  }
  return el('div', { class: 'b-answer', key: 'answer', attributes: { inert: true } }, draw())
}
