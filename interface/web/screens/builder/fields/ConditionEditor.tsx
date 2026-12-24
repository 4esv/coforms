// FM-2, FM-5: one condition as rows of field, comparison and value, joined by
// "all" or "any". What the rows cannot draw stays as it was read and is edited
// as JSON, so nothing that the CLI wrote is lost (DF-4).

import { Button } from '@astryxdesign/core/Button'
import { DateInput } from '@astryxdesign/core/DateInput'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { type ReactNode, useState } from 'react'
import { fieldName, stepName } from '../../../../app/builder/edits.js'
import {
  type BuilderField,
  type BuilderModel,
  CHOICE_CONTROLS,
  type CompareOp,
  type Condition,
  conditionOf,
  type Literal,
  optionList,
  treeOf,
} from '../../../../app/builder/model.js'
import { PlusIcon, TrashIcon } from '../../../ui/icons.js'
import { conditionSentence } from '../state/places.js'
import css from './fields.module.css'
import { LiveText } from './LiveText.js'

type Compare = Extract<Condition, { kind: 'compare' }>

const OP_WORDS: Readonly<Record<CompareOp, string>> = {
  '==': 'is',
  '!=': 'is not',
  '>': 'is more than',
  '>=': 'is at least',
  '<': 'is less than',
  '<=': 'is at most',
  in: 'is one of',
}
const DATE_WORDS: Partial<Record<CompareOp, string>> = {
  '>': 'is after',
  '>=': 'is on or after',
  '<': 'is before',
  '<=': 'is on or before',
}

/** The comparisons that make sense for a field. */
function opsOf(field: BuilderField | undefined): readonly CompareOp[] {
  const control = field?.control
  if (control === 'checkbox' || control === 'yes-no') return ['==']
  if (control === 'number' || control === 'money' || control === 'date')
    return ['==', '!=', '>', '>=', '<', '<=']
  if (control !== undefined && CHOICE_CONTROLS.has(control)) return ['==', '!=', 'in']
  return ['==', '!=']
}

/** The value that a new comparison with a field starts with. */
function firstValue(field: BuilderField | undefined): Literal {
  if (field === undefined) return ''
  if (field.control === 'checkbox') return true
  if (field.control === 'yes-no') return 'yes'
  if (field.control === 'number' || field.control === 'money') return 0
  return CHOICE_CONTROLS.has(field.control) ? (optionList(field)[0] ?? '') : ''
}

/** The fields that a condition can read, each once, in the order of the form. */
export function readable(model: BuilderModel): readonly BuilderField[] {
  const found = new Map<string, BuilderField>()
  for (const step of model.steps) {
    for (const field of step.fields) {
      if (['static', 'signature', 'file', 'repeating'].includes(field.control)) continue
      if (!found.has(field.key)) found.set(field.key, field)
    }
  }
  return [...found.values()]
}

/** The first comparison that a new condition offers. */
export function firstCondition(model: BuilderModel, without?: string): Condition {
  const others = readable(model).filter((entry) => entry.key !== without)
  // A choice has a value to start with; a text would compare with nothing.
  const field = others.find((entry) => firstValue(entry) !== '') ?? others[0]
  return { kind: 'compare', op: '==', left: field?.key ?? 'context.step', right: firstValue(field) }
}

export function ConditionEditor(props: {
  readonly condition: Condition
  readonly model: BuilderModel
  readonly onChange: (condition: Condition) => void
  readonly isDisabled?: boolean
}): ReactNode {
  const { condition, model, onChange, isDisabled = false } = props
  const [json, setJson] = useState<string | undefined>(undefined)
  const [wrong, setWrong] = useState(false)
  const rows =
    condition.kind === 'compare'
      ? [condition]
      : condition.kind === 'group' && condition.items.every((item) => item.kind === 'compare')
        ? (condition.items as readonly Compare[])
        : undefined
  const joined = condition.kind === 'group' ? condition.op : 'and'
  const write = (next: readonly Compare[], op: 'and' | 'or' = joined): void => {
    const [only] = next
    if (only === undefined) return
    onChange(next.length === 1 ? only : { kind: 'group', op, items: [...next] })
  }
  if (json !== undefined) {
    return (
      <div className={css.condition}>
        <TextArea
          label="Condition as JSON Logic"
          rows={6}
          width="100%"
          value={json}
          {...(wrong
            ? { status: { type: 'error' as const, message: 'This is not valid JSON.' } }
            : {})}
          onChange={(text) => {
            setJson(text)
            setWrong(false)
          }}
        />
        <div className={css.conditionEnd}>
          <Button
            label="Use this condition"
            size="sm"
            onClick={() => {
              try {
                onChange(conditionOf(JSON.parse(json)))
                setJson(undefined)
              } catch {
                setWrong(true)
              }
            }}
          />
          <Button label="Cancel" size="sm" variant="ghost" onClick={() => setJson(undefined)} />
        </div>
      </div>
    )
  }
  return (
    <div className={css.condition}>
      {rows === undefined ? (
        <p className={css.sentence}>{conditionSentence(model, condition)}</p>
      ) : (
        <>
          {rows.length > 1 ? (
            <Selector
              label="How the conditions join"
              isLabelHidden
              size="sm"
              isDisabled={isDisabled}
              value={joined}
              onChange={(op) => write(rows, op === 'or' ? 'or' : 'and')}
              options={[
                { value: 'and', label: 'All of these are true' },
                { value: 'or', label: 'Any of these is true' },
              ]}
            />
          ) : null}
          {rows.map((row, index) => (
            <CompareRow
              // biome-ignore lint/suspicious/noArrayIndexKey: a comparison has no identity but its place
              key={index}
              row={row}
              model={model}
              isDisabled={isDisabled}
              onChange={(next) => write(rows.map((held, at) => (at === index ? next : held)))}
              {...(rows.length > 1
                ? { onRemove: () => write(rows.filter((_, at) => at !== index)) }
                : {})}
            />
          ))}
        </>
      )}
      {isDisabled ? null : (
        <div className={css.conditionEnd}>
          {rows === undefined ? null : (
            <Button
              label="Add comparison"
              size="sm"
              variant="ghost"
              icon={<Icon icon={PlusIcon} size="sm" />}
              onClick={() => write([...rows, firstCondition(model) as Compare])}
            />
          )}
          <Button
            label="Edit as JSON"
            size="sm"
            variant="ghost"
            onClick={() => setJson(JSON.stringify(treeOf(condition), null, 2))}
          />
        </div>
      )}
    </div>
  )
}

function CompareRow(props: {
  readonly row: Compare
  readonly model: BuilderModel
  readonly onChange: (next: Compare) => void
  readonly onRemove?: () => void
  readonly isDisabled: boolean
}): ReactNode {
  const { row, model, onChange, isDisabled } = props
  const fields = readable(model)
  const field = fields.find((entry) => entry.key === row.left)
  const ops = opsOf(field)
  const words = (op: CompareOp): string =>
    (field?.control === 'date' ? DATE_WORDS[op] : undefined) ?? OP_WORDS[op]
  const known = field !== undefined || row.left.startsWith('context.')
  return (
    <div className={css.compare}>
      <Selector
        label="Field"
        isLabelHidden
        size="sm"
        width="100%"
        hasSearch={fields.length > 8}
        isDisabled={isDisabled}
        placeholder="Choose a field"
        value={row.left === '' ? undefined : row.left}
        {...(known
          ? {}
          : { status: { type: 'error' as const, message: 'This field does not exist.' } })}
        options={[
          ...fields.map((entry) => ({ value: entry.key, label: fieldName(entry) })),
          { value: 'context.step', label: 'The open step' },
          ...(known ? [] : [{ value: row.left, label: row.left }]),
        ]}
        onChange={(left) => {
          if (left === null) return
          const next = fields.find((entry) => entry.key === left)
          onChange({
            kind: 'compare',
            left,
            op: opsOf(next).includes(row.op) && row.op !== 'in' ? row.op : '==',
            right: left === 'context.step' ? (model.steps[0]?.key ?? '') : firstValue(next),
          })
        }}
      />
      <div className={css.compareValue}>
        <Selector
          label="Comparison"
          isLabelHidden
          size="sm"
          isDisabled={isDisabled}
          value={row.op}
          options={[...new Set([...ops, row.op])].map((op) => ({ value: op, label: words(op) }))}
          onChange={(value) => {
            const op = value as CompareOp
            const right =
              op === 'in'
                ? Array.isArray(row.right)
                  ? row.right
                  : [row.right as string]
                : Array.isArray(row.right)
                  ? (row.right[0] ?? '')
                  : row.right
            onChange({ ...row, op, right })
          }}
        />
        <div className={css.grow}>
          <ValueInput
            row={row}
            field={field}
            model={model}
            isDisabled={isDisabled}
            onChange={onChange}
          />
        </div>
        {props.onRemove === undefined || isDisabled ? null : (
          <IconButton
            label="Remove comparison"
            size="sm"
            variant="ghost"
            icon={<Icon icon={TrashIcon} size="sm" />}
            onClick={props.onRemove}
          />
        )}
      </div>
    </div>
  )
}

function ValueInput(props: {
  readonly row: Compare
  readonly field: BuilderField | undefined
  readonly model: BuilderModel
  readonly onChange: (next: Compare) => void
  readonly isDisabled: boolean
}): ReactNode {
  const { row, field, onChange } = props
  const set = (right: Literal): void => onChange({ ...row, right })
  const shared = {
    label: 'Value',
    isLabelHidden: true,
    size: 'sm' as const,
    width: '100%',
    isDisabled: props.isDisabled,
  }
  const pick = (options: readonly { value: string; label: string }[], read = set): ReactNode => (
    <Selector
      {...shared}
      value={String(row.right)}
      options={[
        ...options,
        ...(options.some((entry) => entry.value === String(row.right))
          ? []
          : [{ value: String(row.right), label: String(row.right) || 'Choose' }]),
      ]}
      onChange={(value) => value !== null && read(value)}
    />
  )
  if (row.left === 'context.step')
    return pick(props.model.steps.map((step) => ({ value: step.key, label: stepName(step) })))
  if (field?.control === 'checkbox')
    return pick(
      [
        { value: 'true', label: 'Checked' },
        { value: 'false', label: 'Not checked' },
      ],
      (value) => set(value === 'true')
    )
  if (field?.control === 'yes-no')
    return pick([
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'No' },
    ])
  if (field !== undefined && CHOICE_CONTROLS.has(field.control)) {
    const options = optionList(field)
    if (row.op === 'in')
      return (
        <MultiSelector
          {...shared}
          placeholder="Choose"
          options={[...options]}
          value={Array.isArray(row.right) ? row.right.map(String) : [String(row.right)]}
          onChange={(value) => set([...value])}
        />
      )
    return pick(options.map((value) => ({ value, label: value })))
  }
  if (field?.control === 'number' || field?.control === 'money')
    return (
      <NumberInput
        {...shared}
        isWheelEnabled={false}
        value={typeof row.right === 'number' ? row.right : null}
        onChange={(value: number | null) => set(value ?? 0)}
      />
    )
  if (field?.control === 'date')
    return (
      <DateInput
        {...shared}
        {...(/^\d{4}-\d{2}-\d{2}$/.test(String(row.right))
          ? { value: String(row.right) as NonNullable<Parameters<typeof DateInput>[0]['value']> }
          : {})}
        onChange={(value) => set(value ?? '')}
      />
    )
  return (
    <LiveText
      label="Value"
      isLabelHidden
      placeholder="Value"
      value={Array.isArray(row.right) ? row.right.join(', ') : String(row.right)}
      isDisabled={props.isDisabled}
      onChange={(text) =>
        set(row.op === 'in' ? text.split(',').map((entry) => entry.trim()) : text)
      }
    />
  )
}
