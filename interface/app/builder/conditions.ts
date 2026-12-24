// Issue #264, #294, FM-2, FM-5, WF-1, S05, ADR 0008: the condition builder.
// It draws one JSON Logic tree as comparisons, groups and negations; a tree it
// cannot draw stays JSON text, which is saved once it parses.

import { el, press } from './dom.js'
import { defaultCondition } from './edits.js'
import {
  COMPARE_OPS,
  type CompareOp,
  type Condition,
  isCompareOp,
  type Literal,
  literalText,
  optionList,
  scriptOf,
  splitList,
  treeOf,
} from './model.js'
import { type Builder, input, row, select } from './state.js'

/** The comparisons as a person picks them; the sentence above shows their signs. */
const COMPARE_WORDS: Readonly<Record<CompareOp, string>> = {
  '==': 'is',
  '!=': 'is not',
  '<': 'is less than',
  '<=': 'is at most',
  '>': 'is more than',
  '>=': 'is at least',
  in: 'is one of',
}

export type ConditionOptions = {
  readonly condition: Condition
  readonly where: string
  readonly labels: ReadonlyMap<string, string>
  /** Take the changed condition; `typing` is true while a person types in it. */
  readonly set: (next: Condition, typing?: boolean) => void
}

export function renderCondition(builder: Builder, options: ConditionOptions): HTMLElement {
  const { condition, where, labels, set } = options
  const disabled = !builder.build
  const script = condition.kind === 'json' ? scriptOf(condition.text) : undefined
  const kind =
    script !== undefined ? 'ts' : condition.kind === 'group' ? condition.op : condition.kind
  return el(
    'div',
    {
      class: `b-condition condition-${condition.kind}`,
      key: `${where} ${condition.kind}`,
      dataset: { condition: condition.kind },
    },
    row(
      'Condition',
      select({
        value: kind,
        where: `${where}/kind`,
        dataset: { conditionKind: '' },
        disabled,
        choices: [
          ['compare', 'One comparison'],
          ['and', 'All of these'],
          ['or', 'Any of these'],
          ['not', 'The opposite of'],
          ['ts', 'Written in TypeScript'],
          ['json', 'Written as JSON Logic'],
        ],
        onPick: (next) => set(conditionAs(next, condition, labels)),
      })
    ),
    condition.kind === 'compare'
      ? renderCompare(builder, condition, options, disabled)
      : condition.kind === 'json'
        ? script === undefined
          ? renderJson(builder, condition, options)
          : renderScript(builder, script, options)
        : condition.kind === 'not'
          ? renderCondition(builder, {
              ...options,
              condition: condition.item,
              where: `${where}/not`,
              set: (item, typing) => set({ kind: 'not', item }, typing),
            })
          : renderGroup(builder, condition, options)
  )
}

function renderCompare(
  builder: Builder,
  condition: Extract<Condition, { kind: 'compare' }>,
  options: ConditionOptions,
  disabled: boolean
): HTMLElement {
  const { where, labels, set } = options
  const known = choicesOf(builder, condition.left)
  const values: [string, string][] = [
    ...labels.entries(),
    ['context.step', 'Step'],
    ['context.user', 'User'],
  ]
  if (!values.some(([key]) => key === condition.left)) values.push([condition.left, condition.left])
  return el(
    'div',
    { class: 'b-compare' },
    row(
      'Value',
      select({
        value: condition.left,
        where: `${where}/left`,
        dataset: { conditionLeft: '' },
        disabled,
        choices: values,
        onPick: (left) => set({ ...condition, left }),
      })
    ),
    row(
      'Compare',
      select({
        value: condition.op,
        where: `${where}/op`,
        dataset: { conditionOp: '' },
        disabled,
        choices: COMPARE_OPS.map((op) => [op, COMPARE_WORDS[op]] as const),
        onPick: (op) => {
          if (isCompareOp(op))
            set({ ...condition, op, right: literalOf(literalText(condition.right), op) })
        },
      })
    ),
    known !== undefined && condition.op !== 'in'
      ? row(
          'With',
          select({
            value: String(condition.right),
            where: `${where}/right`,
            dataset: { conditionRight: '' },
            disabled,
            choices: [['', 'Choose'] as const, ...known],
            onPick: (text) => set({ ...condition, right: literalOf(text, condition.op) }),
          })
        )
      : row(
          condition.op === 'in' ? 'These, separated by commas' : 'With',
          input({
            value: literalText(condition.right),
            where: `${where}/right`,
            dataset: { conditionRight: '' },
            disabled,
            onInput: (text) => set({ ...condition, right: literalOf(text, condition.op) }, true),
          })
        )
  )
}

/** The values a field can hold, when it is a choice. */
function choicesOf(
  builder: Builder,
  key: string
): readonly (readonly [string, string])[] | undefined {
  const field = builder.model.steps.flatMap((step) => step.fields).find((one) => one.key === key)
  if (field?.control === 'yes-no')
    return [
      ['yes', 'Yes'],
      ['no', 'No'],
    ]
  if (field?.control === 'checkbox')
    return [
      ['true', 'Checked'],
      ['false', 'Not checked'],
    ]
  if (field?.control !== 'select' && field?.control !== 'radio') return undefined
  return optionList(field).map((option) => [option, option] as const)
}

function renderGroup(
  builder: Builder,
  condition: Extract<Condition, { kind: 'group' }>,
  options: ConditionOptions
): HTMLElement {
  const { where, labels, set } = options
  const withItems = (items: Condition[], typing?: boolean): void =>
    set({ ...condition, items }, typing)
  return el(
    'div',
    { class: 'b-group' },
    condition.items.map((item, index) =>
      el(
        'div',
        { class: 'b-group-item', key: String(index), dataset: { conditionItem: String(index) } },
        renderCondition(builder, {
          ...options,
          condition: item,
          where: `${where}/${index}`,
          set: (next, typing) =>
            withItems(
              condition.items.map((entry, at) => (at === index ? next : entry)),
              typing
            ),
        }),
        press({
          label: 'Remove',
          kind: 'quiet',
          disabled: !builder.build || condition.items.length <= 1,
          dataset: { removeCondition: String(index) },
          onClick: () => withItems(condition.items.filter((_, at) => at !== index)),
        })
      )
    ),
    press({
      label: 'Add condition',
      icon: 'plus',
      kind: 'quiet',
      disabled: !builder.build,
      dataset: { addCondition: '' },
      onClick: () => withItems([...condition.items, defaultCondition(labels)]),
    })
  )
}

/** A rule in TypeScript (#296): its source, without the JSON around it. */
function renderScript(
  builder: Builder,
  script: NonNullable<ReturnType<typeof scriptOf>>,
  options: ConditionOptions
): HTMLElement {
  return el(
    'label',
    { class: 'b-row' },
    el('span', { class: 'b-row-label' }, 'TypeScript'),
    el('textarea', {
      value: script.ts,
      rows: 5,
      disabled: !builder.build,
      spellcheck: false,
      class: 'b-code',
      dataset: { conditionScript: '', field: `${options.where}/script` },
      onChange: (event) => {
        const ts = (event.currentTarget as HTMLTextAreaElement).value
        options.set({ kind: 'json', text: JSON.stringify({ ...script, ts }) })
      },
    }),
    el(
      'span',
      { class: 'hint' },
      'Returns true or false. “data” holds the answers, each under the name of its field.'
    )
  )
}

function renderJson(
  builder: Builder,
  condition: Extract<Condition, { kind: 'json' }>,
  options: ConditionOptions
): HTMLElement {
  const at = `${options.where}/json`
  const unread = builder.unread.get(at)
  return el(
    'label',
    { class: 'b-row' },
    el('span', { class: 'b-row-label' }, 'JSON Logic'),
    el('textarea', {
      value: unread ?? condition.text,
      disabled: !builder.build,
      spellcheck: false,
      class: 'b-code',
      dataset: { conditionJson: '', field: at },
      onChange: (event) => {
        const text = (event.currentTarget as HTMLTextAreaElement).value
        try {
          JSON.parse(text)
        } catch {
          builder.unread.set(at, text)
          builder.render()
          return
        }
        builder.unread.delete(at)
        options.set({ kind: 'json', text })
      },
    }),
    unread === undefined
      ? null
      : el('span', { class: 'field-error' }, 'This is not valid JSON, so it is not saved.')
  )
}

/** The condition of another kind that keeps as much of the current one as the kind allows. */
function conditionAs(
  kind: string,
  current: Condition,
  labels: ReadonlyMap<string, string>
): Condition {
  if (kind === 'and' || kind === 'or')
    return { kind: 'group', op: kind, items: current.kind === 'group' ? current.items : [current] }
  if (kind === 'not') return { kind: 'not', item: current }
  if (kind === 'ts') return { kind: 'json', text: JSON.stringify({ ts: 'return true' }) }
  if (kind === 'json') return { kind: 'json', text: JSON.stringify(treeOf(current)) }
  return current.kind === 'compare' ? current : defaultCondition(labels)
}

/**
 * The literal a comparison names (FM-5): a number when it reads as one, a
 * boolean for true and false, the text otherwise; `in` takes a list.
 */
function literalOf(text: string, op: CompareOp): Literal {
  return op === 'in' ? splitList(text).map(scalarOf) : scalarOf(text.trim())
}

function scalarOf(text: string): string | number | boolean {
  if (text === 'true') return true
  if (text === 'false') return false
  return /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(text) ? Number(text) : text
}
