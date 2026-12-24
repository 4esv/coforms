// Issue #294, DR-1, FM-2, FM-3, AS-1: the form of a step as one person sees
// it, drawn by the same code that draws the real form. The rules follow the
// answers typed here. Beside it stands who gets each step. It sends nothing;
// the dry run asks the engine (A9).

import { buildForm } from '../controls.js'
import { formModel, type JsonValue } from '../form.js'
import { button, ply } from '../ui.js'
import { el, press } from './dom.js'
import { buttonWords, lists, outcomeWords, stepName, wordsOf } from './edits.js'
import {
  type BuilderStep,
  type Condition,
  conditionText,
  decidesTogether,
  splitList,
} from './model.js'
import { type Builder, nameOf, placeOf, select, whoActs } from './state.js'

/** Whether a person gets a step: yes, no, or only the submission can say. */
export type Turn = 'yes' | 'no' | 'maybe'

const STARTER = 'starter'

/** Whether a person gets a step, from its targets and the teams (AS-1). */
export function turnOf(
  step: BuilderStep,
  person: string,
  members: ReadonlyMap<string, readonly string[]>,
  first: boolean
): Turn {
  if (person === '') return 'maybe'
  if (first) return 'yes'
  let turn: Turn = 'no'
  for (const target of step.targets) {
    if (target === STARTER) {
      if (person === STARTER) return 'yes'
      turn = 'maybe'
    } else if (/^(field|manager-of|group):/.test(target)) turn = 'maybe'
    else if (target.startsWith('team:')) {
      if (members.get(target)?.includes(person) === true) return 'yes'
    } else if (target.replace(/^user:/, '') === person) return 'yes'
  }
  return person === STARTER && turn === 'no' ? 'maybe' : turn
}

/** What a condition says about the answers; undefined for one that only the engine reads. */
export function holds(
  condition: Condition,
  answers: ReadonlyMap<string, unknown>
): boolean | undefined {
  switch (condition.kind) {
    case 'json':
      return undefined
    case 'not': {
      const inner = holds(condition.item, answers)
      return inner === undefined ? undefined : !inner
    }
    case 'group': {
      const all = condition.items.map((item) => holds(item, answers))
      if (all.includes(undefined)) return undefined
      return condition.op === 'and' ? all.every(Boolean) : all.some(Boolean)
    }
    case 'compare': {
      if (condition.left.startsWith('context.')) return undefined
      const held = answers.get(condition.left)
      const right = condition.right as string | number | boolean
      if (condition.op === 'in')
        return Array.isArray(condition.right) && condition.right.includes(held as never)
      if (condition.op === '==') return String(held ?? '') === String(right)
      if (condition.op === '!=') return String(held ?? '') !== String(right)
      if (held === undefined || held === null || held === '') return false
      const [a, b] =
        typeof right === 'number' ? [Number(held), right] : [String(held), String(right)]
      if (condition.op === '<') return a < b
      if (condition.op === '<=') return a <= b
      return condition.op === '>' ? a > b : a >= b
    }
  }
}

/** The fields a step shows, requires and leaves open, after its rules. */
export function shownFields(
  step: BuilderStep,
  answers: ReadonlyMap<string, unknown>,
  acts: boolean
): { readonly visible: string[]; readonly editable: string[]; readonly required: string[] } {
  const keys = step.fields.map((field) => field.key)
  const visible = new Set(keys.filter((key) => lists(step.visible, key)))
  const editable = new Set(
    acts && !decidesTogether(step) ? keys.filter((key) => lists(step.editable, key)) : []
  )
  const required = new Set(step.fields.filter((field) => field.required).map((field) => field.key))
  for (const rule of step.rules) {
    if (holds(rule.when, answers) !== true) continue
    for (const target of splitList(rule.targets)) {
      const inside = target.startsWith('section:')
        ? step.fields
            .filter((field) => field.section === target.slice('section:'.length))
            .map((field) => field.key)
        : [target]
      for (const key of inside) {
        if (rule.effect === 'show') visible.add(key)
        else if (rule.effect === 'hide' || rule.effect === 'skip') visible.delete(key)
        else if (rule.effect === 'require') required.add(key)
        else if (rule.effect === 'lock') editable.delete(key)
      }
    }
  }
  return {
    visible: keys.filter((key) => visible.has(key)),
    editable: [...editable],
    required: [...required],
  }
}

function personWords(builder: Builder): string {
  if (builder.preview === '' || builder.preview === undefined) return 'Whoever gets the step'
  return builder.preview === STARTER ? 'The person who starts it' : nameOf(builder, builder.preview)
}

export function renderPreview(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const person = builder.preview ?? ''
  const turn = turnOf(step, person, builder.members, index === 0)
  const acts = turn !== 'no'
  const lists = shownFields(step, builder.answers, acts)
  const values = Object.fromEntries(builder.answers) as Record<string, JsonValue>
  const view = buildForm(
    formModel(builder.sync.view(), step.key, values, lists),
    () => acts,
    builder.directory.users.map((entry) => ({
      id: entry.target.replace(/^user:/, ''),
      displayName: entry.name,
    }))
  )
  // The form keeps its elements while the answers do not change what it shows.
  view.form.dataset.key = `preview ${JSON.stringify([step.raw, lists, acts])}`
  view.form.dataset.keep = ''
  const read = (): void => {
    for (const [key, value] of Object.entries(view.read())) builder.answers.set(key, value)
    const now = shownFields(step, builder.answers, acts)
    if (JSON.stringify(now) !== JSON.stringify(lists)) builder.render()
  }
  view.form.addEventListener('input', read)
  view.form.addEventListener('change', read)
  const outcomes = splitList(step.outcomes)
  const skipped =
    step.skipWhen !== undefined && holds(step.skipWhen, builder.answers) === true
      ? conditionText(
          step.skipWhen,
          new Map(
            builder.model.steps.flatMap((entry) =>
              entry.fields.map((field) => [field.key, field.label || wordsOf(field.key)] as const)
            )
          )
        )
      : undefined
  return el(
    'div',
    {
      class: 'b-canvas b-preview',
      key: 'preview',
      dataset: { previewing: person, turn, place: `canvas:${step.key}` },
    },
    el(
      'div',
      { class: 'b-preview-bar' },
      el(
        'label',
        { class: 'b-preview-who' },
        el('span', {}, 'See it as'),
        select({
          value: person,
          where: 'preview/person',
          dataset: { previewPerson: '' },
          choices: [
            ['', 'Whoever gets the step'],
            [STARTER, 'The person who starts it'],
            ...builder.directory.users.map(
              (entry) => [entry.target.replace(/^user:/, ''), entry.name] as const
            ),
          ],
          onPick: (value) => {
            builder.preview = value
            builder.render()
          },
        })
      ),
      press({
        label: 'Done',
        dataset: { previewClose: '' },
        onClick: () => {
          builder.preview = undefined
          builder.render()
        },
      })
    ),
    el(
      'div',
      { class: `b-page ${ply(index)}` },
      el(
        'header',
        { class: 'b-page-head', key: 'head' },
        el('div', { class: 'b-page-title' }, el('h2', {}, stepName(step)))
      ),
      skipped === undefined
        ? null
        : el(
            'p',
            { class: 'b-note', dataset: { previewSkipped: '' } },
            `Nobody gets this step with these answers: ${skipped}.`
          ),
      acts
        ? null
        : el(
            'p',
            { class: 'b-note', dataset: { previewNoTurn: '' } },
            `${personWords(builder)} does not get this step. It goes to ${whoActs(builder, step)}.`
          ),
      view.form,
      acts
        ? el(
            'footer',
            { class: 'b-answers' },
            outcomes.map((outcome, at) =>
              el(
                'div',
                { class: 'b-answer-way', key: outcome },
                button({
                  label: buttonWords(builder.model, step, outcome),
                  ...(at === 0 ? { kind: 'primary' as const } : {}),
                  onClick: () => {
                    const next = builder.model.steps[index + 1]
                    if (
                      next !== undefined &&
                      outcome !== 'send_back' &&
                      step.transitions[outcome] === undefined
                    )
                      builder.select(next.key, undefined, 'step')
                  },
                }),
                el('span', { class: 'small muted' }, outcomeWords(builder.model, step, outcome))
              )
            )
          )
        : null
    )
  )
}

const TURNS: Readonly<Record<Turn, string>> = {
  yes: 'Gets it',
  maybe: 'Depends on the submission',
  no: 'Does not get it',
}

/** Who sees what at which step, for the person of the preview. */
export function renderPeopleOfSteps(builder: Builder): HTMLElement {
  const person = builder.preview ?? ''
  return el(
    'aside',
    { class: 'b-side-list', key: 'turns', dataset: { turns: '' }, aria: { label: 'Steps' } },
    el('h2', {}, personWords(builder)),
    el(
      'ol',
      {},
      builder.model.steps.map((step, index) => {
        const turn = turnOf(step, person, builder.members, index === 0)
        const open = shownFields(step, builder.answers, turn !== 'no')
        const count = (amount: number): string => `${amount} ${amount === 1 ? 'field' : 'fields'}`
        return el(
          'li',
          { key: step.key },
          el(
            'button',
            {
              type: 'button',
              class: `b-turn ${ply(index)}`,
              dataset: { turnStep: step.key, turn, field: `${placeOf(step.key)}/turn` },
              aria: { current: step.key === builder.step ? 'true' : undefined },
              onClick: () => builder.select(step.key, undefined, 'step'),
            },
            el('span', { class: 'b-group-title' }, stepName(step)),
            person === ''
              ? null
              : el(
                  'span',
                  { class: 'small' },
                  index === 0 ? 'Fills it in and sends it' : TURNS[turn]
                ),
            el(
              'span',
              { class: 'small muted' },
              turn === 'no'
                ? `Goes to ${whoActs(builder, step)}`
                : [
                    open.editable.length === 0
                      ? open.visible.length === 0
                        ? ''
                        : `Reads ${count(open.visible.length)}`
                      : `Fills in ${count(open.editable.length)}`,
                    splitList(step.outcomes)
                      .map((outcome) => buttonWords(builder.model, step, outcome))
                      .join(', '),
                  ]
                    .filter((part) => part !== '')
                    .join('. ')
            )
          )
        )
      })
    )
  )
}
