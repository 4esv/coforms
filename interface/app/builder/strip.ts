// Issue #294, WF-1, AS-1, AS-7, S05: the flow as a row of sheets, one for each
// step in its colour: who acts, what they can answer, when it is skipped and
// who must decide. Between two sheets a step can be added; a sheet moves by
// its handle or by its buttons.

import { icon, ply } from '../ui.js'
import { el, press } from './dom.js'
import { startDrag } from './drag.js'
import { addStep, fieldLabels, moveStep, stepName, wordsOf } from './edits.js'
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
      aria: { label: 'Steps of the flow' },
    },
    steps.map((step, index) => [
      insertPoint(builder, index),
      renderSheet(builder, step, index, steps.length),
    ]),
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

function renderSheet(
  builder: Builder,
  step: BuilderStep,
  index: number,
  count: number
): HTMLElement {
  const place = placeOf(step.key)
  const current = step.key === builder.step
  const conflicts = builder.sync
    .conflicts()
    .filter((conflict) => conflict.path.startsWith(`/steps/${step.key}/`)).length
  const outcomes = splitList(step.outcomes).map(wordsOf).join(', ')
  const move = (by: -1 | 1): void => {
    builder.edit(`move ${step.key}`, (model) => moveStep(model, step.key, index + by))
    builder.focus = `move/${step.key}/${by}`
    builder.render()
  }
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
    current && builder.build
      ? el(
          'span',
          { class: 'b-sheet-tools', key: 'tools' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-quiet btn-icon b-grip',
              title: 'Drag to move this step',
              dataset: { grip: step.key },
              aria: { label: `Move ${stepName(step)}. Use the arrow keys.` },
              onPointerdown: (event) =>
                startDrag(event, {
                  axis: 'x',
                  rows: () => [...builder.root.querySelectorAll<HTMLElement>('[data-sheet]')],
                  onDrop: (key, before) =>
                    builder.edit(`move ${key}`, (model) => {
                      const others = model.steps.filter((entry) => entry.key !== key)
                      const to = others.findIndex((entry) => entry.key === before)
                      moveStep(model, key, to === -1 ? others.length : to)
                    }),
                }),
              onKeydown: (event) => {
                if (event.key === 'ArrowLeft' && index > 0) move(-1)
                else if (event.key === 'ArrowRight' && index < count - 1) move(1)
                else return
                event.preventDefault()
              },
            },
            icon('grip')
          ),
          press({
            label: 'Move earlier',
            icon: 'left',
            iconOnly: true,
            kind: 'quiet',
            disabled: index === 0,
            dataset: { moveStep: '-1', field: `move/${step.key}/-1` },
            onClick: () => move(-1),
          }),
          press({
            label: 'Move later',
            icon: 'right',
            iconOnly: true,
            kind: 'quiet',
            disabled: index === count - 1,
            dataset: { moveStep: '1', field: `move/${step.key}/1` },
            onClick: () => move(1),
          })
        )
      : null,
    flags(builder, place, true),
    glow(builder, place)
  )
}
