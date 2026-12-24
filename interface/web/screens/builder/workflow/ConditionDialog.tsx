// FM-2, FM-5, WF-1, S05, ADR 0008: a condition, built from rows: a field, a
// comparison and a value, in groups that hold all, any or none of their rows.
// The TypeScript of it is one switch away, and the server's reason for refusing
// it stands under the source.

import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { MultiSelector } from '@astryxdesign/core/MultiSelector'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { Selector } from '@astryxdesign/core/Selector'
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput } from '@astryxdesign/core/TextInput'
import { type ReactNode, useState } from 'react'
import { stepName } from '../../../../app/builder/edits.js'
import {
  type BuilderModel,
  type CompareOp,
  type Condition,
  type Literal,
  optionList,
  splitList,
  treeOf,
} from '../../../../app/builder/model.js'
import { Problem } from '../../../lib/errors.js'
import { conditionWords, moneyValue } from '../../../lib/words.js'
import { ActionDialog } from '../../../ui/dialogs.js'
import { PersonField } from '../../../ui/fields.js'
import { PlusIcon, TrashIcon } from '../../../ui/icons.js'
import {
  comparisonOn,
  comparisonsFor,
  type Drawn,
  type DrawnGroup,
  drawnRoot,
  fromSource,
  type GroupMode,
  isCompare,
  isVisual,
  type Readable,
  sourceOf,
  toTypeScript,
  undrawn,
  unfinished,
  valueFor,
  valueKind,
  withField,
} from './condition.js'
import css from './condition.module.css'
import type { LabelledFields } from './facts.js'

const MODES: readonly { readonly value: GroupMode; readonly label: string }[] = [
  { value: 'all', label: 'All of these are true' },
  { value: 'any', label: 'Any of these is true' },
  { value: 'none', label: 'None of these is true' },
  { value: 'not-all', label: 'Not all of these are true' },
]

export interface ConditionDialogProps {
  readonly title: string
  /** What the condition decides: "Skip this step when". */
  readonly lead: string
  readonly model: BuilderModel
  readonly fields: LabelledFields
  /** What a row can read. */
  readonly readable: readonly Readable[]
  readonly value: Condition | undefined
  /** Take the condition; answers why it could not be saved, and then the dialog stays. */
  readonly onSave: (condition: Condition | undefined) => Promise<string | undefined>
  readonly onClose: () => void
}

export function ConditionDialog(props: ConditionDialogProps): ReactNode {
  const { model, fields, readable, value } = props
  const started = value === undefined ? undefined : sourceOf(value)
  const [mode, setMode] = useState<'rows' | 'source'>(
    value !== undefined && !isVisual(value) ? 'source' : 'rows'
  )
  const [root, setRoot] = useState<DrawnGroup>(() => {
    const held = drawnRoot(value === undefined || !isVisual(value) ? undefined : value)
    return held.items.length > 0 ? held : { ...held, items: [comparisonOn(readable[0]) as Drawn] }
  })
  const [source, setSource] = useState(
    started?.source ?? (value === undefined ? '' : toTypeScript(value))
  )
  const [label, setLabel] = useState(started?.label ?? '')
  const [refused, setRefused] = useState<string | undefined>(undefined)

  const built = undrawn(root)
  const next = mode === 'rows' ? built : fromSource({ source, label })
  const incomplete = mode === 'rows' ? unfinished(built) : source.trim() === ''
  const sentence = conditionWords(treeOf(built), fields)

  const switchTo = (to: string): void => {
    if (to === 'source' && source.trim() === '' && !unfinished(built))
      setSource(toTypeScript(built))
    setMode(to === 'source' ? 'source' : 'rows')
    setRefused(undefined)
  }
  return (
    <ActionDialog
      open
      title={props.title}
      width={760}
      onClose={props.onClose}
      action={{
        label: 'Save condition',
        disabled: incomplete,
        onAction: async () => {
          const reason = await props.onSave(next)
          setRefused(reason)
          return reason === undefined
            ? undefined
            : new Problem('refused', 'The condition was not saved.')
        },
      }}
    >
      <div className={css.top}>
        <span className={css.lead}>{props.lead}</span>
        <SegmentedControl
          label="How to write the condition"
          value={mode}
          onChange={switchTo}
          size="sm"
        >
          <SegmentedControlItem value="rows" label="Builder" />
          <SegmentedControlItem value="source" label="TypeScript" />
        </SegmentedControl>
      </div>
      {mode === 'rows' ? (
        <>
          {readable.length === 0 ? (
            <p className={css.quiet}>
              The steps before this one ask for nothing that a condition can read.
            </p>
          ) : (
            <GroupRows group={root} set={setRoot} model={model} readable={readable} depth={0} />
          )}
          <p className={css.sentence} data-condition-sentence="" aria-live="polite">
            {incomplete ? (
              <span className={css.quiet}>Choose a field and a value in every row.</span>
            ) : (
              <>
                <span className={css.quiet}>{props.lead}</span> {sentence}.
              </>
            )}
          </p>
        </>
      ) : (
        <div className={css.source}>
          <TextArea
            label="Expression"
            description="Reads answers from data by their key, and gives true or false. The server checks it when it is saved."
            rows={6}
            value={source}
            hasSpellCheck={false}
            onChange={(text) => {
              setSource(text)
              setRefused(undefined)
            }}
            {...(refused === undefined
              ? {}
              : { status: { type: 'error' as const, message: refused } })}
            data-condition-source=""
          />
          <TextInput
            label="In words"
            description="What people read instead of the source, for example in the history of a request."
            value={label}
            placeholder="Total is over 50,000"
            onChange={(text) => setLabel(text)}
          />
          <details className={css.keys}>
            <summary>Keys that it can read</summary>
            <ul>
              {readable.map((entry) => (
                <li key={entry.key}>
                  <code>data.{entry.key}</code> <span>{entry.label}</span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </ActionDialog>
  )
}

interface RowsProps {
  readonly model: BuilderModel
  readonly readable: readonly Readable[]
  readonly depth: number
}

function GroupRows(
  props: RowsProps & {
    readonly group: DrawnGroup
    readonly set: (group: DrawnGroup) => void
    readonly end?: ReactNode
  }
): ReactNode {
  const { group, set, readable, depth } = props
  const change = (items: readonly Drawn[]): void => set({ ...group, items })
  const replace = (at: number, node: Drawn): void =>
    change(group.items.map((item, index) => (index === at ? node : item)))
  return (
    <fieldset
      className={css.group}
      data-depth={depth}
      data-condition-group={group.mode}
      aria-label={MODES.find((mode) => mode.value === group.mode)?.label}
    >
      <div className={css.groupHead}>
        <Selector
          label="How the rows combine"
          isLabelHidden
          size="sm"
          width={236}
          options={[...MODES]}
          value={group.mode}
          onChange={(mode: string | null) => set({ ...group, mode: (mode ?? 'all') as GroupMode })}
        />
        {props.end}
      </div>
      <div className={css.rows}>
        {group.items.map((item, index) => {
          const remove = (
            <IconButton
              label={item.kind === 'group' ? 'Remove group' : 'Remove condition'}
              size="sm"
              variant="ghost"
              icon={<Icon icon={TrashIcon} size="sm" />}
              onClick={() => change(group.items.filter((_, at) => at !== index))}
            />
          )
          const key = index
          if (item.kind === 'group') {
            return (
              <GroupRows
                key={key}
                {...props}
                group={item}
                depth={depth + 1}
                set={(node) => replace(index, node)}
                end={remove}
              />
            )
          }
          if (item.kind === 'kept') {
            return (
              <div key={key} className={css.row} data-kept="">
                <code className="truncate">{toTypeScript(item.condition)}</code>
                {remove}
              </div>
            )
          }
          return (
            <CompareRow
              key={key}
              {...props}
              row={item}
              set={(node) => replace(index, node)}
              end={remove}
            />
          )
        })}
      </div>
      <div className={css.add}>
        <Button
          label="Add condition"
          size="sm"
          variant="ghost"
          icon={<Icon icon={PlusIcon} size="sm" />}
          data-add-condition=""
          onClick={() => change([...group.items, comparisonOn(readable[0]) as Drawn])}
        />
        {depth < 3 ? (
          <Button
            label="Add group"
            size="sm"
            variant="ghost"
            icon={<Icon icon={PlusIcon} size="sm" />}
            onClick={() =>
              change([
                ...group.items,
                { kind: 'group', mode: 'any', items: [comparisonOn(readable[0]) as Drawn] },
              ])
            }
          />
        ) : null}
      </div>
    </fieldset>
  )
}

type Compare = Extract<Drawn, { kind: 'compare' }>

function CompareRow(
  props: RowsProps & {
    readonly row: Compare
    readonly set: (row: Drawn) => void
    readonly end: ReactNode
  }
): ReactNode {
  const { row, set, readable, model } = props
  const held = readable.find((entry) => entry.key === row.left)
  const steps = [...new Set(readable.map((entry) => entry.step))]
  return (
    <div className={css.row} data-condition-row={row.left}>
      <Selector
        label="Field"
        isLabelHidden
        size="sm"
        hasSearch={readable.length > 8}
        placeholder="Choose a field"
        {...(held === undefined ? {} : { value: held.key })}
        {...(held === undefined && row.left !== ''
          ? { status: { type: 'error' as const, message: 'This field is not there' } }
          : {})}
        options={steps.map((step) => ({
          type: 'section' as const,
          title: stepName(model.steps.find((entry) => entry.key === step) ?? { key: step }),
          options: readable
            .filter((entry) => entry.step === step)
            .map((entry) => ({ value: entry.key, label: entry.label })),
        }))}
        onChange={(key: string | null) => {
          const field = readable.find((entry) => entry.key === key)
          if (field !== undefined) set(withField(row, field) as Drawn)
        }}
      />
      <Selector
        label="Comparison"
        isLabelHidden
        size="sm"
        value={row.op}
        options={comparisonsFor(held?.field).map(([value, label]) => ({ value, label }))}
        onChange={(op: string | null) => {
          if (op !== null && isCompare(op))
            set({ ...row, op, right: valueFor(held?.field, op, row.right) })
        }}
      />
      <Value row={row} readable={held} set={(right) => set({ ...row, right })} />
      {props.end}
    </div>
  )
}

/** The value of a comparison, in the control that fits the field. */
function Value(props: {
  readonly row: { readonly op: CompareOp; readonly right: Literal }
  readonly readable: Readable | undefined
  readonly set: (value: Literal) => void
}): ReactNode {
  const { row, set } = props
  const field = props.readable?.field
  const kind = valueKind(field, row.op)
  const shared = { label: 'Value', isLabelHidden: true, size: 'sm' as const }
  const text = Array.isArray(row.right) ? row.right.join(', ') : String(row.right)
  switch (kind) {
    case 'number':
    case 'money':
      return (
        <NumberInput
          {...shared}
          isWheelEnabled={false}
          placeholder="0"
          {...(kind === 'money' ? { formatValue: (amount: number) => moneyValue(amount) } : {})}
          value={typeof row.right === 'number' ? row.right : null}
          onChange={(value: number) => set(value)}
          data-condition-value=""
        />
      )
    case 'boolean':
      return (
        <Selector
          {...shared}
          value={row.right === false ? 'no' : 'yes'}
          options={[
            { value: 'yes', label: 'Checked' },
            { value: 'no', label: 'Not checked' },
          ]}
          onChange={(value: string | null) => set(value !== 'no')}
        />
      )
    case 'yes-no':
      return (
        <Selector
          {...shared}
          value={text}
          options={[
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
          onChange={(value: string | null) => set(value ?? 'yes')}
        />
      )
    case 'choice':
      return (
        <Selector
          {...shared}
          placeholder="Choose"
          {...(text === '' ? {} : { value: text })}
          options={field === undefined ? [] : [...optionList(field)]}
          onChange={(value: string | null) => set(value ?? '')}
        />
      )
    case 'choices':
      return (
        <MultiSelector
          {...shared}
          placeholder="Choose"
          triggerDisplay="labels"
          options={field === undefined ? [] : [...optionList(field)]}
          value={Array.isArray(row.right) ? row.right.map(String) : []}
          onChange={(value) => set(value)}
        />
      )
    case 'person':
      return (
        <PersonField
          label="Value"
          value={text === '' ? undefined : text}
          onChange={(id) => set(id ?? '')}
        />
      )
    case 'list':
      return (
        <TextInput
          {...shared}
          placeholder="One, two, three"
          value={text}
          onChange={(next) =>
            set(
              next.endsWith(',') || next.endsWith(' ') ? [...splitList(next), ''] : splitList(next)
            )
          }
        />
      )
    default:
      return (
        <TextInput {...shared} placeholder="Value" value={text} onChange={(next) => set(next)} />
      )
  }
}
