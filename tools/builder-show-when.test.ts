import { expect, test } from 'vitest'
import type { FlowStep } from '../engine/definition.js'
import { evaluateRules } from '../engine/rules.js'
import { stepOf } from '../interface/app/builder/edits.js'
import {
  applyEdit,
  type BuilderModel,
  type Condition,
  readModel,
} from '../interface/app/builder/model.js'
import {
  drawnRule,
  hidesNothing,
  ruleWords,
  writtenRule,
} from '../interface/web/screens/builder/fields/rules.js'
import { problemsOf } from '../interface/web/screens/builder/state/problems.js'
import { formState, type Values } from '../interface/web/ui/form/model.js'

const FORM = {
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [{ starter: 'starter' }],
      fields: [
        { key: 'kind', control: 'select', label: 'Kind', options: ['Laptop', 'Other'] },
        { key: 'which', control: 'text', label: 'Which one' },
      ],
    },
  ],
} as Record<string, unknown>

const OTHER: Condition = { kind: 'compare', op: '==', left: 'kind', right: 'Other' }
const first = (form: Record<string, unknown>) => {
  const step = stepOf(readModel(form), 'request')
  if (step === undefined) throw new Error('no step')
  return step
}
/** The form after a person chose what happens to a field, and when. */
const choose = (effect: 'show' | 'hide', form = FORM) =>
  applyEdit(form, (model: BuilderModel) => {
    const step = stepOf(model, 'request')
    step?.rules.push({ ...writtenRule(step, 'which', effect, OTHER), targets: 'which' })
  })
/** Whether the field shows: on the page while somebody fills it in, and to the engine. */
const shows = (form: Record<string, unknown>, values: Values): readonly boolean[] => [
  formState(form, 'request', values).fields.some((field) => field.key === 'which'),
  evaluateRules(
    (form.steps as FlowStep[])[0] as FlowStep,
    { kind: null, which: null, ...values } as never,
    'ada'
  ).fields.which?.visible === true,
]

test('FM-2 “Show when” hides the field while the condition does not hold', () => {
  const form = choose('show')
  expect(shows(form, { kind: 'Other' })).toEqual([true, true])
  expect(shows(form, { kind: 'Laptop' })).toEqual([false, false])
  expect(shows(form, {}), 'nobody chose a kind yet').toEqual([false, false])
  const step = first(form)
  const [rule] = step.rules
  if (rule === undefined) throw new Error('no rule')
  expect(drawnRule(rule), 'the builder shows what the person chose').toEqual({
    effect: 'show',
    when: OTHER,
  })
  expect(ruleWords(readModel(form), step, rule)).toBe('Shown when Kind is Other')
  expect(hidesNothing(step, rule)).toBe(false)
})

test('FM-2 “Hide when” stays what it was', () => {
  const form = choose('hide')
  expect(shows(form, { kind: 'Other' })).toEqual([false, false])
  expect(shows(form, { kind: 'Laptop' })).toEqual([true, true])
  const [rule] = first(form).rules
  if (rule === undefined) throw new Error('no rule')
  expect(drawnRule(rule)).toEqual({ effect: 'hide', when: OTHER })
})

test('FM-2 a field that the step leaves out keeps the rule that brings it', () => {
  const [step] = FORM.steps as Record<string, unknown>[]
  const form = choose('show', { ...FORM, steps: [{ ...step, visible: ['kind'] }] })
  expect(first(form).rules[0]?.effect).toBe('show')
  expect(shows(form, { kind: 'Other' })).toEqual([true, true])
  expect(shows(form, { kind: 'Laptop' })).toEqual([false, false])
  expect(hidesNothing(first(form), first(form).rules[0] as never)).toBe(false)
})

test('FM-2 a rule that shows what already stands there says so', () => {
  const form = applyEdit(FORM, (model) => {
    stepOf(model, 'request')?.rules.push({ when: OTHER, effect: 'show', targets: 'which' })
  })
  expect(shows(form, { kind: 'Laptop' }), 'it hides nothing').toEqual([true, true])
  const step = first(form)
  const [rule] = step.rules
  if (rule === undefined) throw new Error('no rule')
  expect(hidesNothing(step, rule)).toBe(true)
  expect(ruleWords(readModel(form), step, rule)).toBe('Always shown, also when Kind is not Other')
  expect(problemsOf(readModel(form))).toEqual([
    {
      level: 'warning',
      words: 'Which one in Request is always shown, also when Kind is not Other',
      place: 'step:request/field:which',
    },
  ])
})
