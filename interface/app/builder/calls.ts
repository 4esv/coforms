// SE-6, SE-7, FM-6, ADR 0023: "When this step is done, send" and "Take the
// options from" in the builder. The server lists the operations that this
// person may name; what a call sends is edited in words (mapping.ts).

import { type Connection, listConnectors } from '../../client/client.js'
import type { Child } from '../ui.js'
import { el, press } from './dom.js'
import { fieldName, fieldOf, stepOf, wordsOf } from './edits.js'
import {
  type Call,
  callsOf,
  FACTS,
  fieldKeysOf,
  firstParams,
  type Source,
  setCalls,
  setOptionsFrom,
  sourceOf,
  textExpression,
} from './mapping.js'
import { type BuilderField, type BuilderStep, splitList } from './model.js'
import { type Builder, check, placeOf, row, select } from './state.js'

/** The connections of each open builder; undefined until the server answered. */
const known = new WeakMap<Builder, { list?: readonly Connection[] }>()

function connectionsOf(builder: Builder): readonly Connection[] | undefined {
  const held = known.get(builder)
  if (held !== undefined) return held.list
  const entry: { list?: readonly Connection[] } = {}
  known.set(builder, entry)
  const answered = (list: readonly Connection[]): void => {
    entry.list = list
    builder.render()
  }
  // Without them the page still shows what the form holds.
  listConnectors().then(answered, () => answered([]))
  return undefined
}

function operationsOf(
  builder: Builder,
  access: 'read' | 'write',
  held: string | undefined
): readonly (readonly [string, string])[] {
  const list = (connectionsOf(builder) ?? []).flatMap((connection) =>
    connection.operations
      .filter((operation) => operation.access === access)
      .map(
        (operation) =>
          [
            `${connection.name}.${operation.name}`,
            `${wordsOf(connection.name)}: ${wordsOf(operation.name).toLowerCase()}`,
          ] as const
      )
  )
  // What the form names stays in the list, also when it is not connected here.
  return held === undefined || held === '' || list.some(([name]) => name === held)
    ? list
    : [...list, [held, `${held} (not connected)`]]
}

const parametersOf = (builder: Builder, operation: string): readonly string[] => {
  const [connector, name] = operation.split('.')
  return (
    connectionsOf(builder)
      ?.find((entry) => entry.name === connector)
      ?.operations.find((entry) => entry.name === name)?.parameters ?? []
  )
}

/** Where a choice field takes its options from (FM-6). Nothing shows where nothing can be chosen. */
export function renderOptionsFrom(builder: Builder, step: BuilderStep, field: BuilderField): Child {
  const held = typeof field.raw?.optionsFrom === 'string' ? field.raw.optionsFrom : ''
  const reads = operationsOf(builder, 'read', held)
  if (reads.length === 0) return null
  const where = `${placeOf(step.key, field.key)}/optionsFrom`
  return row(
    'Take the options from',
    select({
      value: held,
      where,
      dataset: { optionsFrom: '' },
      disabled: !builder.build,
      choices: [['', 'The list in this form'], ...reads],
      onPick: (value) =>
        builder.edit(where, (model) => {
          const entry = fieldOf(stepOf(model, step.key), field.key)
          if (entry !== undefined) setOptionsFrom(entry, value)
        }),
    }),
    held === '' ? undefined : 'The list below shows when that system does not answer.'
  )
}

/** What the step sends to other systems when it is done (SE-7). */
export function renderCalls(builder: Builder, step: BuilderStep, index: number): HTMLElement {
  const calls = callsOf(step)
  const writes = operationsOf(builder, 'write', undefined)
  const where = `${placeOf(step.key)}/calls`
  const change = (what: string, next: readonly Call[], typing = false): void =>
    builder.edit(
      `${where}/${what}`,
      (model) => {
        const held = stepOf(model, step.key)
        if (held !== undefined) setCalls(held, next)
      },
      typing
    )
  return el(
    'details',
    {
      class: 'b-group-box',
      key: 'group calls',
      open: calls.length > 0,
      dataset: { group: 'calls' },
    },
    el(
      'summary',
      {},
      el('span', { class: 'b-group-title' }, 'When this step is done, send'),
      el(
        'span',
        { class: 'small muted' },
        calls.length === 0
          ? 'Nothing'
          : calls.map((call) => wordsOf(call.operation.split('.')[0] ?? '')).join(', ')
      )
    ),
    el(
      'div',
      { class: 'b-group-body' },
      calls.map((call, at) =>
        renderCall(builder, step, index, call, at, (next, what, typing) =>
          change(
            `${at}/${what}`,
            next === undefined
              ? calls.filter((_, place) => place !== at)
              : calls.map((entry, place) => (place === at ? next : entry)),
            typing
          )
        )
      ),
      writes.length === 0
        ? el(
            'p',
            { class: 'hint', dataset: { callsNone: '' } },
            'No connection sends anything yet. An administrator adds one under Connections.'
          )
        : row(
            calls.length === 0 ? 'Send it to' : 'Send it to one more',
            select({
              value: '',
              where: `${where}/add`,
              dataset: { callAdd: '' },
              disabled: !builder.build,
              choices: [['', 'Choose'], ...writes],
              onPick: (operation) => {
                if (operation === '') return
                const params = firstParams(builder.model, parametersOf(builder, operation))
                change('add', [...calls, { operation, params }])
              },
            })
          )
    )
  )
}

type Set = (next: Call | undefined, what: string, typing?: boolean) => void

function renderCall(
  builder: Builder,
  step: BuilderStep,
  index: number,
  call: Call,
  at: number,
  set: Set
): HTMLElement {
  const where = `${placeOf(step.key)}/calls/${at}`
  const outcomes = splitList(step.outcomes)
  const params = call.params ?? {}
  const declared = parametersOf(builder, call.operation)
  const names = [...new Set([...declared, ...Object.keys(params)])]
  const setParam = (name: string, expression: unknown, typing = false): void => {
    const { [name]: _before, ...rest } = params
    // A value keeps its place among the others.
    const next =
      expression === undefined
        ? rest
        : name in params
          ? { ...params, [name]: expression }
          : { ...params, [name]: expression }
    set({ ...call, params: next }, `param ${name}`, typing)
  }
  const free = valueChoices(builder).filter(([path]) => {
    const name = path.replace(/^context\./, '')
    return !(name in params) && !declared.includes(name)
  })
  return el(
    'div',
    { class: 'b-rule', key: `call ${at}`, dataset: { call: call.operation } },
    el(
      'div',
      { class: 'b-call-head' },
      select({
        value: call.operation,
        where: `${where}/operation`,
        dataset: { callOperation: '' },
        disabled: !builder.build,
        choices: operationsOf(builder, 'write', call.operation),
        onPick: (operation) =>
          set(
            {
              ...call,
              operation,
              params: firstParams(builder.model, parametersOf(builder, operation)),
            },
            'operation'
          ),
      }),
      press({
        label: 'Send nothing here',
        icon: 'trash',
        iconOnly: true,
        kind: 'quiet',
        disabled: !builder.build,
        dataset: { callRemove: '' },
        onClick: () => set(undefined, 'remove'),
      })
    ),
    // The request form has one way to be sent, so there is nothing to choose.
    index === 0 || outcomes.length < 2
      ? null
      : el(
          'fieldset',
          { class: 'b-call-when' },
          el('legend', {}, 'After the answer'),
          outcomes.map((outcome) =>
            check({
              checked: call.outcomes === undefined || call.outcomes.includes(outcome),
              label: wordsOf(outcome),
              where: `${where}/outcome:${outcome}`,
              dataset: { callOutcome: outcome },
              disabled: !builder.build,
              onPick: (on) => {
                const held = call.outcomes ?? outcomes
                const next = outcomes.filter((entry) =>
                  entry === outcome ? on : held.includes(entry)
                )
                // A call that no answer causes would be no call, so the last one stays.
                if (next.length === 0) return builder.render()
                const { outcomes: _all, ...rest } = call
                set(
                  next.length === outcomes.length ? rest : { ...rest, outcomes: next },
                  'outcomes'
                )
              },
            })
          )
        ),
    names.map((name) =>
      renderParam(builder, {
        name,
        where: `${where}/param:${name}`,
        expression: params[name],
        fixed: declared.includes(name),
        set: (expression, typing) => setParam(name, expression, typing),
      })
    ),
    free.length === 0 || declared.length > 0
      ? null
      : row(
          'Send this as well',
          select({
            value: '',
            where: `${where}/more`,
            dataset: { callMore: '' },
            disabled: !builder.build,
            choices: [['', 'Choose'], ...free],
            onPick: (path) => {
              if (path !== '') setParam(path.replace(/^context\./, ''), { var: path })
            },
          })
        )
  )
}

/** The answers of the form and the facts of the submission, each by its path. */
function valueChoices(builder: Builder): readonly (readonly [string, string])[] {
  return [
    ...builder.model.steps.flatMap((step) =>
      step.fields
        .filter((field) => field.control !== 'static')
        .map((field) => [field.key, fieldName(field)] as const)
    ),
    ...FACTS.map(([name, label]) => [`context.${name}`, label] as const),
  ]
}

function renderParam(
  builder: Builder,
  options: {
    readonly name: string
    readonly where: string
    readonly expression: unknown
    /** The operation asks for it by name, so it stays in the list. */
    readonly fixed: boolean
    readonly set: (expression: unknown, typing?: boolean) => void
  }
): HTMLElement {
  const { name, where, expression, fixed, set } = options
  const keys = fieldKeysOf(builder.model)
  const source: Source = sourceOf(expression, keys)
  const disabled = !builder.build
  const picked = source.kind === 'value' ? `= ${source.path}` : source.kind
  const values = valueChoices(builder).map(([path, label]) => [`= ${path}`, label] as const)
  const lost = source.kind === 'value' && !values.some(([value]) => value === picked)
  return el(
    'div',
    { class: 'b-param', key: `param ${name}`, dataset: { param: name } },
    row(
      wordsOf(name),
      select({
        value: picked,
        where,
        dataset: { paramSource: '' },
        disabled,
        choices: [
          ['none', fixed ? 'Nothing' : 'Leave it out'],
          ['text', 'A text'],
          ...values,
          ...(lost ? [[picked, `${picked.slice(2)} (gone)`] as const] : []),
          ...(source.kind === 'other' ? [['other', 'As the definition says'] as const] : []),
        ],
        onPick: (value) => {
          if (value === 'none') set(undefined)
          else if (value === 'text') set('')
          else if (value.startsWith('= ')) set({ var: value.slice(2) })
        },
      })
    ),
    source.kind === 'other' ? el('code', { class: 'small' }, source.json) : null,
    source.kind === 'text'
      ? el('textarea', {
          value: source.text,
          rows: 3,
          disabled,
          aria: { label: `The text of ${wordsOf(name)}` },
          dataset: { paramText: '', field: `${where}/text` },
          onInput: (event) =>
            set(textExpression((event.currentTarget as HTMLTextAreaElement).value, keys), true),
        })
      : null,
    source.kind === 'text'
      ? select({
          value: '',
          where: `${where}/insert`,
          dataset: { paramInsert: '' },
          disabled,
          choices: [['', 'Put an answer in the text'], ...valueChoices(builder)],
          onPick: (path) => {
            if (path === '') return
            const space = source.text === '' || /\s$/.test(source.text) ? '' : ' '
            set(textExpression(`${source.text}${space}{{${path}}}`, keys))
          },
        })
      : null
  )
}
