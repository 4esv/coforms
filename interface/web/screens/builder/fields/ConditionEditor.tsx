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
import {
  asksForAnswer,
  firstRow,
  firstValue,
  opsOf,
  type Row,
  type RowOp,
  readableIn,
  rowOn,
  rowsOf,
  unrowed,
  wordsOfOp,
} from './rows.js'

export function ConditionEditor(props: {
  readonly condition: Condition
  readonly model: BuilderModel
  /** The place of the step: a condition reads what was asked by then. */
  readonly index: number
  /** The field that the condition is about, which it does not read. */
  readonly about?: string
  readonly onChange: (condition: Condition) => void
  readonly isDisabled?: boolean
}): ReactNode {
  const { condition, model, index: at, onChange, isDisabled = false } = props
  const fields = readableIn(model, at, props.about)
  const [json, setJson] = useState<string | undefined>(undefined)
  const [wrong, setWrong] = useState(false)
  const rows = rowsOf(condition)
  const joined = condition.kind === 'group' ? condition.op : 'and'
  const write = (next: readonly Row[], op: 'and' | 'or' = joined): void => {
    const [only] = next
    if (only === undefined) return
    onChange(next.length === 1 ? unrowed(only) : { kind: 'group', op, items: next.map(unrowed) })
  }
  const more = firstRow(model, at, props.about)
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
              fields={fields}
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
          {rows === undefined || more === undefined ? null : (
            <Button
              label="Add comparison"
              size="sm"
              variant="ghost"
              icon={<Icon icon={PlusIcon} size="sm" />}
              onClick={() => write([...rows, more])}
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
  readonly row: Row
  readonly model: BuilderModel
  readonly fields: readonly BuilderField[]
  readonly onChange: (next: Row) => void
  readonly onRemove?: () => void
  readonly isDisabled: boolean
}): ReactNode {
  const { row, model, fields, onChange, isDisabled } = props
  const field = fields.find((entry) => entry.key === row.left)
  const ops = opsOf(field).map(([op]) => op)
  const known = field !== undefined || row.left.startsWith('context.')
  const later = model.steps
    .flatMap((step) => step.fields)
    .find((entry) => entry.key === row.left && field === undefined)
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
          : {
              status: {
                type: 'error' as const,
                message:
                  later === undefined
                    ? 'This field does not exist.'
                    : 'It is asked later than here.',
              },
            })}
        options={[
          ...fields.map((entry) => ({ value: entry.key, label: fieldName(entry) })),
          // The step is the same for every rule here, so only a condition that reads it offers it.
          ...(row.left === 'context.step'
            ? [{ value: 'context.step', label: 'The open step' }]
            : []),
          ...(known
            ? []
            : [{ value: row.left, label: later === undefined ? row.left : fieldName(later) }]),
        ]}
        onChange={(left) => {
          if (left === null) return
          const next = fields.find((entry) => entry.key === left)
          if (next === undefined) return
          const fresh = rowOn(next)
          const op =
            opsOf(next).some(([held]) => held === row.op) && row.op !== 'in' ? row.op : fresh.op
          onChange({ left, op, right: asksForAnswer(op) ? '' : fresh.right })
        }}
      />
      <div className={css.compareValue}>
        <Selector
          label="Comparison"
          isLabelHidden
          size="sm"
          isDisabled={isDisabled}
          value={row.op}
          options={[...new Set([...ops, row.op])].map((op) => ({
            value: op,
            label: wordsOfOp(op, field),
          }))}
          onChange={(value) => {
            const op = value as RowOp
            // "Is answered" has no value, so a comparison after it starts with one.
            const held = asksForAnswer(row.op) ? firstValue(field) : row.right
            const one = Array.isArray(held) ? (held[0] ?? '') : held
            const many = Array.isArray(held) ? held : [held as string]
            onChange({ ...row, op, right: asksForAnswer(op) ? '' : op === 'in' ? many : one })
          }}
        />
        <div className={css.grow}>
          {asksForAnswer(row.op) ? null : (
            <ValueInput
              row={row}
              field={field}
              model={model}
              isDisabled={isDisabled}
              onChange={onChange}
            />
          )}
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
  readonly row: Row
  readonly field: BuilderField | undefined
  readonly model: BuilderModel
  readonly onChange: (next: Row) => void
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
