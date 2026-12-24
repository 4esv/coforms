// Issue #294, WF-1, AS-1, AS-7, S05: the flow as a row of sheets, one for each
// step in its colour: who acts, what they can answer, when it is skipped and
// who must decide. Between two sheets a step can be added; a sheet moves by
// dragging it, or by the commands of its step.

import { ply } from '../ui.js'
import { el, press } from './dom.js'
import { startDrag } from './drag.js'
import { addStep, buttonWords, fieldLabels, moveStep, stepName } from './edits.js'
import { type BuilderStep, conditionText, splitList } from './model.js'
import {
  type Builder,
  completionWords,
  conflictsAt,
  flags,
  glow,
  placeOf,
  whoActs,
} from './state.js'

export function renderStrip(builder: Builder): HTMLElement {
  const { steps } = builder.model
  return el(
    'ol',
    {
      class: 'b-strip',
      key: 'strip',
      dataset: { strip: '', place: 'strip' },
      aria: { label: 'Steps' },
    },
    steps.map((step, index) => [insertPoint(builder, index), renderSheet(builder, step, index)]),
    el(
      'li',
      { class: 'b-add', key: 'add step' },
      press({
        label: 'Add step',
        icon: 'plus',
        disabled: !builder.build,
        dataset: { addStep: '' },
        onClick: () => insert(builder, steps.length),
      })
    )
  )
}

function insert(builder: Builder, at: number): void {
  let key = ''
  builder.edit(`add step ${at}`, (model) => {
    key = addStep(model, at)
  })
  builder.select(key, undefined, 'step')
}

function insertPoint(builder: Builder, at: number): HTMLElement | null {
  if (at === 0) return null
  return el(
    'li',
    { class: 'b-insert', key: `insert ${at}` },
    press({
      label: `Add a step before step ${at + 1}`,
      icon: 'plus',
      iconOnly: true,
      disabled: !builder.build,
      dataset: { insertStep: String(at) },
      onClick: () => insert(builder, at),
    })
  )
}

/** Move a step one place; the focus stays on the control that moved it. */
export function moveBy(builder: Builder, key: string, by: -1 | 1, focus: string): void {
  const at = builder.model.steps.findIndex((step) => step.key === key) + by
  if (at < 0 || at >= builder.model.steps.length) return
  builder.edit(`move ${key}`, (model) => moveStep(model, key, at))
  builder.focus = focus
  builder.render()
}

function renderSheet(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const place = placeOf(step.key)
  const current = step.key === builder.step
  const conflicts = builder.sync
    .conflicts()
    .filter((conflict) => conflict.path.startsWith(`/steps/${step.key}/`)).length
  const outcomes = splitList(step.outcomes)
    .map((outcome) => buttonWords(builder.model, step, outcome))
    .join(', ')
  return el(
    'li',
    {
      class: `b-sheet ${ply(index)}${current ? ' is-current' : ''}${builder.recent.has(place) ? ' is-recent' : ''}`,
      key: builder.identity.get(place) ?? place,
      dataset: { sheet: step.key, name: step.key, place: `sheet:${step.key}` },
    },
    el(
      'button',
      {
        type: 'button',
        class: 'b-sheet-open',
        dataset: { selectStep: String(index), field: `sheet/${step.key}` },
        aria: { pressed: current },
        // A sheet moves by dragging it with a mouse; a thumb scrolls the row, and the
        // commands of the step move it (canvas.ts).
        onPointerdown: (event) => {
          if (event.pointerType !== 'mouse' || !builder.build) return
          startDrag(event, {
            axis: 'x',
            rows: () => [...builder.root.querySelectorAll<HTMLElement>('[data-sheet]')],
            onDrop: (key, before) =>
              builder.edit(`move ${key}`, (model) => {
                const others = model.steps.filter((entry) => entry.key !== key)
                const to = others.findIndex((entry) => entry.key === before)
                moveStep(model, key, to === -1 ? others.length : to)
              }),
          })
        },
        onKeydown: (event) => {
          const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
          if (by === 0 || !event.altKey || !builder.build) return
          event.preventDefault()
          moveBy(builder, step.key, by, `sheet/${step.key}`)
        },
        onClick: () => builder.select(step.key, undefined, 'step'),
      },
      el('span', { class: 'b-sheet-name' }, `${index + 1}. ${stepName(step)}`),
      el('span', { class: 'b-sheet-line' }, whoActs(builder, step)),
      el('span', { class: 'b-sheet-line muted' }, outcomes === '' ? 'No buttons yet' : outcomes),
      step.completion === '' ? null : el('span', { class: 'b-sheet-line' }, completionWords(step)),
      step.skipWhen === undefined
        ? null
        : el(
            'span',
            { class: 'b-sheet-line' },
            `Skipped when ${conditionText(step.skipWhen, fieldLabels(builder.model))}`
          ),
      conflicts + conflictsAt(builder, place).length === 0
        ? null
        : el('span', { class: 'chip chip-warn' }, 'Needs your choice')
    ),
    flags(builder, place, true),
    glow(builder, place)
  )
}
